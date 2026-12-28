# Orbit

Private control plane: a Cloudflare Worker (`worker/`), a React SPA (`web/`), Go agents (`cmd/`) and a desktop app (`desktop/`, docs/DESKTOP.md). See README.md.

## Before any UI work

Read [docs/DESIGN.md](docs/DESIGN.md) first, every time, and use the two skills it names.

## Rules

- No secrets, tailnet addresses, SSH endpoints or office data in the repository.
- External systems are read-only unless a phase behind an approval gate says otherwise.
- A merge to `main` deploys to production: never merge without the owner's approval.

## Checks

`(cd web && pnpm test && pnpm build)`, `(cd worker && pnpm check)`, `go vet ./... && go test ./...`,
`(cd desktop && pnpm test && pnpm build && cd src-tauri && cargo clippy --all-targets && cargo test)`. A change in `desktop/` needs a new version in `desktop/src-tauri/tauri.conf.json`.
