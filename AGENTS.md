# AGENTS.md

Personal website (`alb1.hu`), built with .NET 10 ASP.NET Core Blazor Server and packaged via Nix flakes. **Public repo — never commit secrets.**

## Project Map

- Solution / project: `Alb1.slnx`, `Hello/Hello.csproj` (SDK pinned in `global.json` to `10.0.0`, `rollForward: latestMinor`).
- Entrypoint & middleware: `Hello/Program.cs`
  - Blazor Interactive Server + `Blazored.LocalStorage`, OpenTelemetry OTLP (`OTEL_EXPORTER_OTLP_ENDPOINT`), reverse-proxy forwarded headers, HTTP logging, bfcache `Cache-Control` override.
  - Serves `Hello/wwwroot/` and (outside `Development`, if present) `/alb1.hu_files` at `/files`.
  - Health endpoint: `GET /healthz`.
- Pages (`Hello/Components/Pages/`):
  - `/` (`Index/Index.razor`)
  - `/cv`, `/oneletrajz` (`Cv/Cv.razor`)
  - `/vikmc` (`VikMc/VikMc.razor`)
  - `/vpknetreg` (`VpkNetreg/VpkNetreg.razor`)
- Root layout & router: `Hello/Components/App.razor`, `Hello/Components/Routes.razor`.
- Static assets: `Hello/wwwroot/` (`css/`, `img/`, `mavir-map.html`, `CascadiaCode.woff2`).
- Nix packaging: `flake.nix`, `flake.lock`, `deps.json`.

## Commands

```sh
# Enter dev shell (.NET 10 SDK + nixfmt)
nix develop

# Local dev server
dotnet run --project Hello/Hello.csproj
dotnet watch --project Hello/Hello.csproj run

# Build & verify Nix package
nix build --no-link
nix flake check
nixfmt --check flake.nix

# Regenerate NuGet lockfile after changing PackageReferences in Hello/Hello.csproj
nix run .#fetch-deps -- ./deps.json
```

## Runtime & Deployment

- The Nix package exports `packages.x86_64-linux.default` (`bin/Hello`) with `DOTNET_CONTENTROOT` pointing to `$out/lib/alb1` so `wwwroot` resolves from any working directory.
- Deployed natively on NixOS host `iron` (`:10001`, `~/.config/nixos/hosts/iron/alb1.nix`).
- Push to `main`, then deploy from `~/.config/nixos` via `deploy alb1` (only deploy when explicitly requested).
- No automated test project currently exists; verify changes with `nix build --no-link`, `nix flake check`, and a local smoke run (`ASPNETCORE_URLS=http://127.0.0.1:19876` + `curl /` and `/healthz`).
