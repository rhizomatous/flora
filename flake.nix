{
  description = "Flora development environment";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
      tools = pkgs: with pkgs; [ go_1_26 nodejs_24 gnumake git curl jq ripgrep ];
    in {
      devShells = forAllSystems (system:
        let pkgs = import nixpkgs { inherit system; };
        in {
          default = pkgs.mkShell { packages = tools pkgs; };
        });

      packages = forAllSystems (system:
        let pkgs = import nixpkgs { inherit system; };
        in {
          devTools = pkgs.buildEnv {
            name = "flora-dev-tools";
            paths = tools pkgs;
          };
        });
    };
}
