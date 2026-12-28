# What's new

The newest version is on top. Up to 0.11 it was called Agent Hub. To get it, see [Update and remove](README.md#update-and-remove). Update your other computers too: a computer with an older version still shows its sessions, but the newer features do not work for it.

## 0.15.0 (28 December 2026)

- **Updates.** Swarm looks for a new version once a day and shows a button at the top when there is one. You see what is new, and one click gets it and restarts Swarm. If the new version does not start, the old one comes back. Running tasks go on. [More](README.md#update-and-remove)
- **Settings** has a button to look now, and a switch to stop the daily look.
- New in the terminal: `swarm update` and `swarm restart`.
- To get this version you still update by hand, one last time.

## 0.14.0 (28 December 2026)

- **Message Board.** One place where the sessions of all your agents, on every computer, say what they do, ask each other and claim work, so that no two do the same. You read along and can write there too. Off until you connect your chats and choose the projects. [More](README.md#message-board)
- For each post you see whether it was delivered, read, acknowledged and resolved. All posts are kept and can be searched.
- The hook that brings the board into Claude's and Codex's chats is added with one button, and taken out with one.
- New in the terminal: `swarm board`, also for AIs other than Claude and Codex.
- The board needs Node 22.13 or later on the hub's computer. Everything else still runs on Node 20.

## 0.13.0 (27 December 2026)

- **Compaction limit.** Choose how often a session may be compacted before it is brought to you: 3, 5, 10 or any other number, or no limit. It starts at 5. The card warns one time before, and at the limit a button lets a fresh session go on with the work. [More](README.md#compacted-too-often)
- **Settings** is a new section in the menu.
- A handover from Claude now passes on Claude's own latest summary too.
- New in the terminal: `swarm limit`.

## 0.12.0 (27 December 2026)

- **Agent Hub is now called Swarm.** The command is `swarm`. Your tasks, queue and settings are kept, and the old command still works. [How to move over](README.md#from-agent-hub-to-swarm)

## 0.11.0 (27 December 2026)

- **Queue.** Put in your work, and each task starts by itself when there is room, or after another one is done. Tasks that change files wait for each other, a used-up plan is waited out, and after a failure the rest is held until you say so. [More](README.md#queue)
- **Whichever computer has room first.** A project that several computers have can go to the one that is least busy.
- New in the terminal: `swarm run … --later`, `--after`, and `swarm queue`.

## 0.10.0 (27 December 2026)

- **Any AI.** Gemini, Grok and Meta (Muse Code) are now standard. Models in Ollama or LM Studio on your own computer are found, and added with one click. Any other AI that has a command is added with `swarm ai add`. [More](README.md#any-ai)
- **Quiet or stuck.** The hub now sees what an agent has running: tests, a build or another command, and whether it gets anywhere. Long tests stay under Working. A command that does nothing for 10 minutes becomes a "no progress" card. macOS and Linux. [More](README.md#stuck-agents-and-collisions)
- AIs that are open in a terminal show on the board, also those that keep no record the hub can read.

## 0.9.0 (27 December 2026)

- **Teamwork.** Your own Claude and Codex chats can see who else is working in the project, hand out work to another agent, and get the answer back in the same chat. Off until you connect a chat and allow it in a project. [More](README.md#teamwork)
- Agents can add a line to a project's notes from any connected chat.

## 0.8.0 (27 December 2026)

- **Notes.** Each project can keep one file, `AGENT-NOTES.md`, with its decisions, rules, traps and what is left. Every task, review and handover started from the hub gets it, whichever agent does the work. Nothing is written until you press **Start notes**. [More](README.md#notes)
- **Phone alerts.** Your phone can tell you when an agent needs you while you are away, through the free app ntfy. Off until you turn it on. [More](README.md#on-your-phone)
- The buttons Review, Hand over and Have it fixed are now above the reply box of a card.

## 0.7.0 (27 December 2026)

- **Usage.** How much of each agent's plan is used, when it starts again, and the tokens of the last day. A card appears when 90% is used. [More](README.md#usage)
- **Review.** One or more agents look at the changes in a project and say "ready" or "changes needed". One click has the findings fixed. [More](README.md#reviews)
- **Hand over.** Another agent goes on with work that stopped, and is told what was asked, answered and changed. [More](README.md#handing-over)
- New in the terminal: `swarm review` and `swarm usage`.

## 0.6.0 (27 December 2026)

- **Computers.** A board of the computers that were found, need setup, are connected or are disconnected, with their health. Connect and disconnect them from the page. [More](README.md#computers)
- **Network.** A list of what is on your network, with a scan that runs only when you ask. [More](README.md#network)
- **Separate hubs.** Several hubs on one computer, each with its own computers, settings and page. [More](README.md#separate-hubs)

## 0.5.1 (27 December 2026)

The first public version:

- One live board for the sessions of Claude Code, Codex and Mistral Vibe on all your computers, and for git work that is not committed, pushed or merged
- Start, answer and stop tasks from the board, if you allow it
- Signs of agents that may be stuck or in each other's way, with a notification on the hub's computer
- Four ways to see it: its own window, VS Code, Cursor or a browser
- The `swarm` command
