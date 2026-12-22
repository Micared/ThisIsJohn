# John

An animated Aseprite avatar powered by Claude. Needs Node 20.12+ and Claude Code, signed in with your Claude plan.

    npm install
    npm start        # opens the John app
    npm run web      # or: use a browser at http://localhost:4317

Replies come through Claude Code on this computer and count against your plan's usage limits, shared with everything else you do in Claude. No API key or credits are needed. If John says he isn't signed in, run `claude auth login`.

This is for your own use. To share John or put him online, switch to the API: Anthropic doesn't allow apps to serve other people through a personal plan. Set `JOHN_BACKEND=api` in `.env`, then:

    ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart

- **Personality:** `SYSTEM` in `server.js`. Model and effort: copy `.env.example` to `.env`.
- **Computer access:** John can list, search and read files without asking. Every command and every file change waits for you to click Allow, and so do places that may hold passwords or keys. What he reads is sent to Claude. New chat stops a command that is still running. The rules are in `access.js`. Not available with `JOHN_BACKEND=api`.
- **Voice:** Qwen3-TTS copies the recording in `voice/` (`long.wav` with its words in `long.txt`; `JOHN_VOICE=short` picks the other). It runs on the graphics card through the Vulkan llama.cpp engine that LM Studio/Bionic installs, so keep that installed. It loads while John opens, so he can speak almost at once, and he remembers whether voice was on. It unloads when you close John, or after ten minutes with voice off. Nothing leaves this computer. Code: `voice.js` and `public/voice.js`.
- **Animations:** edit `../John_Assistant.aseprite`, then run `art/export.ps1`. Each tag is one animation; keep the tag names.
- **`art/build_john.lua`** generated that file from the original drawings. Re-running it overwrites hand edits to `John_Assistant.aseprite`.
- **App window:** `desktop.js`. Changes to any file here show up the next time John opens. If you move this folder, the desktop shortcut needs remaking.
- **Chats:** saved as you go in `chats/`, one file each, including the permission cards and what was in them. John opens on your last one; the Chats button lists the rest. To delete one, close John and delete its file. Claude Code also keeps its own copy under `~/.claude/projects`, with everything John read, so he picks up exactly where he was. It tidies that away after about a month; after that he works from the saved chat. Code: `chats.js`.
- He listens on this computer only. Plugins and MCP servers are switched off (`plan.js`).
