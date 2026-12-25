// The authorization server of an MCP server at <origin>/mcp, for the parity tests: discovery, dynamic client
// registration, PKCE and rotating refresh tokens. argv[2] is JSON: { log, port, cimd?, iss?, wrongIss?, rotate?,
// stall?: [paths], redirectPath?, badServers?, noMetadata?,
//   supported? (scopes of the resource), empty? (optional fields are "" or null), expiresIn? }. GET /control/revoke forgets refresh tokens; /control/fail?error=E fails the
// next refresh with E, after storing `client` in the file `store` when given.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const script = JSON.parse(process.argv[2]);
const record = (entry) => appendFileSync(script.log, `${JSON.stringify(entry)}\n`);
const challenges = new Map();
const refreshTokens = new Set();
let failure;
let issued = 0;
let registered = 0;
let authorized = 0;
let dropping;
const stalled = new Set(script.stall);

const issue = () => {
	issued++;
	refreshTokens.add(`refresh-${issued}`);
	return { access_token: `access-${issued}`, refresh_token: `refresh-${issued}`, token_type: "Bearer" };
};

const server = createServer((request, response) => {
	let body = "";
	request.on("data", (d) => (body += d)).on("end", () => {
		const origin = `http://127.0.0.1:${server.address().port}`;
		const url = new URL(request.url, origin);
		const json = (status, value) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
		if (stalled.has(url.pathname)) {
			response.on("close", () => record({ aborted: { path: url.pathname } }));
			return record({ stalled: url.pathname });
		}
		if (url.pathname === dropping) {
			dropping = undefined;
			return response.destroy();
		}
		const metadata = {
			issuer: script.issuer ?? origin,
			authorization_endpoint: script.authorize ?? `${origin}/authorize`,
			token_endpoint: `${origin}/token`,
			registration_endpoint: `${origin}/register`,
			response_types_supported: ["code"],
			code_challenge_methods_supported: ["S256"],
			token_endpoint_auth_methods_supported: ["none"],
			...(script.cimd ? { client_id_metadata_document_supported: true } : {}),
			...(script.iss ? { authorization_response_iss_parameter_supported: true } : {}),
		};
		switch (url.pathname) {
			case "/.well-known/oauth-protected-resource/mcp":
				return json(200, { resource: `${origin}/mcp`, authorization_servers: [script.badServers ? "not a url" : origin], ...(script.supported ? { scopes_supported: script.supported } : {}) });
			case "/.well-known/oauth-authorization-server":
				return script.noMetadata ? response.writeHead(404).end() : json(200, metadata);
			case "/tenant/metadata":
				return json(200, { ...metadata, issuer: `${origin}/tenant`, authorization_endpoint: `${origin}/tenant/authorize` });
			case "/mcp": {
				if (request.method === "DELETE") record({ deleted: { token: String(request.headers.authorization).slice(7) } });
				if (request.method !== "POST") return response.writeHead(request.method === "DELETE" ? 200 : 405).end();
				if (request.headers.authorization !== `Bearer access-${issued}` || issued === 0) {
					record({ denied: { token: String(request.headers.authorization).slice(7) } });
					return response.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${script.scopes ?? ""}"` }).end("Unauthorized");
				}
				const message = JSON.parse(body);
				if (message.id === undefined) return response.writeHead(202).end();
				const result = message.method === "initialize"
					? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "oauth-test", version: "1.0.0" } }
					: message.method === "tools/call" ? { content: [{ type: "text", text: `token access-${issued}` }] } : { tools: [{ name: "issues", inputSchema: { type: "object" } }] };
				if (message.method === "initialize") response.setHeader("mcp-session-id", "session-1");
				return json(200, { jsonrpc: "2.0", id: message.id, result });
			}
			case "/register": {
				const metadata = JSON.parse(body);
				record({ registration: metadata });
				return json(201, { ...metadata, client_id: `client-${++registered}`, ...(script.empty ? { client_secret: "" } : {}) });
			}
			case "/tenant/authorize":
			case "/authorize": {
				record({ authorization: { ...Object.fromEntries(url.searchParams), path: url.pathname } });
				const code = `code-${++authorized}`;
				challenges.set(code, url.searchParams.get("code_challenge"));
				const redirect = new URL(url.searchParams.get("redirect_uri"));
				if (script.redirectPath) redirect.pathname = script.redirectPath;
				redirect.searchParams.set("code", code);
				redirect.searchParams.set("state", url.searchParams.get("state") ?? "");
				if (script.iss || script.wrongIss) redirect.searchParams.set("iss", script.wrongIss ?? origin);
				return response.writeHead(302, { location: redirect.href }).end();
			}
			case "/token": {
				const params = new URLSearchParams(body);
				record({ token: Object.fromEntries(params), locked: existsSync(script.lock ?? "") });
				if (params.get("grant_type") === "authorization_code") {
					const code = params.get("code");
					const verifier = createHash("sha256").update(params.get("code_verifier") ?? "").digest("base64url");
					if (challenges.get(code) !== verifier) return json(400, { error: "invalid_grant" });
					challenges.delete(code);
					return json(200, { ...issue(), ...(script.empty ? { scope: "" } : {}) });
				}
				const failing = failure;
				failure = undefined;
				if (failing) {
					if (failing.store) {
						const all = JSON.parse(readFileSync(failing.store, "utf8"));
						for (const state of Object.values(all)) state.clientInformation = { client_id: "client-new", redirect_uris: [failing.redirect] };
						writeFileSync(failing.store, JSON.stringify(all));
					}
					return json(400, { error: failing.error });
				}
				if (!refreshTokens.delete(params.get("refresh_token"))) return json(400, { error: "invalid_grant" });
				return setTimeout(() => json(200, { ...issue(), ...(script.empty ? { refresh_token: "", expires_in: null } : {}), ...(script.expiresIn ? { expires_in: script.expiresIn } : {}) }), script.slow ?? 0);
			}
			case "/control/revoke":
				refreshTokens.clear();
				return json(200, {});
			case "/control/drop":
				dropping = url.searchParams.get("path");
				return json(200, {});
			// Makes the last access token stale without touching refresh tokens.
			case "/control/expire":
				issued++;
				return json(200, {});
			case "/control/stall":
				stalled.add(url.searchParams.get("path"));
				return json(200, {});
			case "/control/fail":
				failure = Object.fromEntries(url.searchParams);
				return json(200, {});
			default:
				response.writeHead(404).end();
		}
	});
}).listen(0, "127.0.0.1", () => writeFileSync(script.port, `${server.address().port}\n`));
// The test ends the server; this only covers a test that died.
setTimeout(() => process.exit(0), 30_000);
