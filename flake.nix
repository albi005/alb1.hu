{
  description = "alb1.hu personal website (.NET 10 Blazor Server)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";
  };

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };

      alb1 = pkgs.buildDotnetModule {
        pname = "alb1";
        version = "0.0.1-${self.shortRev or "dirty"}";

        src = ./.;

        projectFile = "Hello/Hello.csproj";
        nugetDeps = ./deps.json;
        dotnet-sdk = pkgs.dotnetCorePackages.sdk_10_0;
        dotnet-runtime = pkgs.dotnetCorePackages.aspnetcore_10_0;
        executables = [ "Hello" ];

        # ASP.NET Core serves wwwroot relative to DOTNET_CONTENTROOT.
        makeWrapperArgs = [
          "--set"
          "DOTNET_CONTENTROOT"
          "${placeholder "out"}/lib/alb1"
        ];

        runtimeDeps = [
          pkgs.openssl
          pkgs.icu
        ];

        meta.mainProgram = "Hello";
      };
    in
    {
      packages.${system} = {
        default = alb1;
        inherit alb1;
      };

      apps.${system}.fetch-deps = {
        type = "app";
        program = "${alb1.fetch-deps}";
        meta.description = "Regenerate NuGet lockfile (deps.json)";
      };

      devShells.${system}.default = pkgs.mkShell {
        packages = [
          pkgs.dotnetCorePackages.sdk_10_0
          pkgs.nixfmt
        ];
      };

      checks.${system}.build = alb1;

      formatter.${system} = pkgs.nixfmt;
    };
}
