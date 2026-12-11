# AGENTS.md: Devban — live wallpapers for Ubuntu / GNOME

Instructions for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. People can read it too.

## What this is
Plays a video, an animated scene or any HTML page as the desktop background, under windows, in the overview and while switching workspaces. Works on Wayland and X11.

## Stack
GNOME Shell extension (JavaScript) in `extension/`, install scripts, helper tools. Licensed GPL.

## Run it
```bash
./install.sh     # then log out and back in
./uninstall.sh
```

## Deploy
Installed locally with `install.sh`.

## Layout
- `docs/`: documentation and notes
- `extension/`: GNOME Shell extension
- `tools/`: developer tools

## Project rules
- Test on the GNOME Shell version in the README. A crashing extension can break the desktop session, so keep changes small and log errors.

## Owner rules (same in every one of Pankaj's repos)

### Git identity: hard rule
- Author every commit as the owner only:
  ```bash
  git config user.name "K S Pankaj"
  git config user.email "pankqx@gmail.com"
  ```
- Never commit with `17rhytms@gmail.com` or any other email.
- No `Co-Authored-By` lines, no "Generated with ..." lines, no AI or tool names and no session links in commit messages, PR titles or PR descriptions.
- Small commits with plain messages that say what changed. Never push a broken build to `main`.

### Safety
- Never commit secrets: `.env` files, API keys, tokens, service-role keys, passwords. Keep `.env.example` (if any) up to date with the names only.
- Do not commit `node_modules/`, build output, caches or editor junk.
- Do not add a dependency without saying what it does and why it is needed.

### Working with Pankaj
- Pankaj rebuilds and extends these projects himself with his private build guides. When he asks how something works or asks for help with a step, explain it in plain English and give a hint first. Write the full solution only when he asks for it.
- Prefer readable code over clever code. Add a short comment where the reason is not obvious.
- Update the README when setup or behaviour changes.
