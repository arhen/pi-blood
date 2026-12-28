# Installs one prebuilt program, pi-blood.exe, in %LOCALAPPDATA%\Programs\pi-blood. No administrator, nothing else is changed.
#   PI_BLOOD_INSTALL_DIR  another directory
#   PI_BLOOD_VERSION      a release tag instead of the latest
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $machine = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    if ($machine -ne 'AMD64') { throw "pi-blood: there is no prebuilt program for Windows on $machine." }
    $dir = if ($env:PI_BLOOD_INSTALL_DIR) { $env:PI_BLOOD_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\pi-blood' }
    if (-not [IO.Path]::IsPathRooted($dir)) { throw 'pi-blood: PI_BLOOD_INSTALL_DIR must be an absolute path.' }
    $tag = if ($env:PI_BLOOD_VERSION) { $env:PI_BLOOD_VERSION } else { 'latest' }
    if ($tag -notmatch '\A[0-9A-Za-z._-]+\z') { throw "pi-blood: not a release tag: $tag" }
    $name = 'pi-blood-windows-x86_64.zip'
    $url = 'https://github.com/arhen/pi-blood/releases'
    $url = if ($tag -eq 'latest') { "$url/latest/download" } else { "$url/download/$tag" }
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('pi-blood.' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory $tmp | Out-Null
    $new = $null
    try {
        try { Invoke-WebRequest -UseBasicParsing "$url/$name" -OutFile "$tmp\$name" } catch { throw "pi-blood: could not download release $tag." }
        try { Invoke-WebRequest -UseBasicParsing "$url/$name.sha256" -OutFile "$tmp\sum" } catch { throw 'pi-blood: the release has no checksum.' }
        $want = ((Get-Content "$tmp\sum" -TotalCount 1) -split '\s+')[0]
        if ((Get-FileHash "$tmp\$name" -Algorithm SHA256).Hash -ne $want) { throw 'pi-blood: the checksum does not match. Nothing was installed.' }
        New-Item -ItemType Directory -Force $dir | Out-Null
        $new = Join-Path $dir ('.pi-blood.' + [Guid]::NewGuid().ToString('N') + '.exe')
        # Only the program is taken from the archive, so its paths do not matter.
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [IO.Compression.ZipFile]::OpenRead("$tmp\$name")
        try {
            $entry = $zip.GetEntry('pi-blood.exe')
            if (-not $entry) { throw 'pi-blood: the archive is damaged.' }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $new)
        } finally { $zip.Dispose() }
        $version = try { & $new --version 2>$null } catch { $null }
        if (-not $version -or $LASTEXITCODE -ne 0) { throw 'pi-blood: the program does not run here. It needs Windows 10 or newer and a processor with AVX2. Nothing was installed.' }
        $at = Join-Path $dir 'pi-blood.exe'
        # A program that runs cannot be replaced, only renamed; the next installation removes it.
        Get-ChildItem $dir -Filter '.pi-blood.*.old' -Force | Remove-Item -Force -ErrorAction SilentlyContinue
        $old = Join-Path $dir ('.pi-blood.' + [Guid]::NewGuid().ToString('N') + '.old')
        if (Test-Path $at) { Move-Item $at $old }
        try { Move-Item $new $at } catch { if (Test-Path $old) { Move-Item $old $at }; throw }
        $new = $null
        Remove-Item $old -Force -ErrorAction SilentlyContinue
        Write-Output "Installed $version in $at"
        if (-not (Get-Command bash.exe -ErrorAction SilentlyContinue) -and -not (Test-Path "$env:ProgramFiles\Git\bin\bash.exe") -and -not (Get-Command git.exe -ErrorAction SilentlyContinue)) {
            Write-Output 'It runs commands with the bash of Git for Windows: https://git-scm.com/download/win'
        }
        if (($env:PATH -split ';') -notcontains $dir) {
            Write-Output "Add it to your PATH: [Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path', 'User') + ';$dir', 'User')"
        }
    } finally {
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
        if ($new) { Remove-Item $new -Force -ErrorAction SilentlyContinue }
    }
}
