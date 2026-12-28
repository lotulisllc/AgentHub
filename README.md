# Swarm

One live page showing what your coding agents are doing on all your computers, and the git work they have left uncommitted, unpushed or unmerged. If you allow it, you can start tasks from it too, with Claude, Codex, Gemini, Grok, Meta, Mistral, a model on your own computer or [any other AI that has a command](#any-ai). You can put work in a [queue](#queue) that starts by itself, have one agent review another's work, hand work over when an agent runs out, keep notes for each project that every agent gets, give all of them one [message board](#message-board), and let your own chats hand out work to the other agents.

It reads the session files that Claude Code, Codex and Mistral Vibe already write, so chats open in VS Code appear without any setup in VS Code. It also sees what they have running, and so tells long tests from an agent that is [stuck](#stuck-agents-and-collisions).

![A 50 second tour with made-up sample data from a bakery: the board, the queue, plan usage, reviews by other agents, project notes, phone alerts, computers, network and git work](docs/demo.gif)

Latest version: 0.15.0. Up to 0.11 it was called Agent Hub: [how to move over](#from-agent-hub-to-swarm). See [What's new](CHANGELOG.md).

## What you need

- Node 20 or later, and for the [message board](#message-board) Node 22.13 or later on the computer with the dashboard (`node --version`; from [nodejs.org](https://nodejs.org) or `brew install node`) and git
- At least one AI, used on that computer before: Claude Code, Codex, Gemini CLI, Grok Build, Muse Code (Meta) or Mistral Vibe. Or [another one](#any-ai)
- macOS or Linux. Windows has not been tried yet

That is enough for one computer. To see your other computers too, do this on each of them first:

1. Turn on remote login. On a Mac: System Settings, General, Sharing, Remote Login. On Linux: install and start the OpenSSH server
2. Set up key login from the computer with the dashboard: `ssh-copy-id <name>@<computer>`, then `ssh <name>@<computer> true` should finish without a question
3. Install Node 20 and git, and put this folder on it (`git clone`, as below)

Then connect them from the page (see [Computers](#computers)). The computer with the dashboard does not need remote login itself.

There is nothing to compile and nothing else to download, apart from the optional Mac window (see below).

## Install and run

Do this in a terminal on the computer where you want to see the dashboard. Put the folder somewhere it can stay: the command, the Mac app and the editor extension all use it from there. The address is under the green Code button on GitHub.

```
git clone <address> swarm
cd swarm
npm link
swarm
```

1. `npm link` gives you the `swarm` command in every folder. If it says "permission denied", use `sudo npm link`, or skip it and write `node bin/swarm.mjs` in place of `swarm`.
2. `swarm` starts the hub in the background and asks where you want to see it: its own window, VS Code, Cursor or Chrome.
3. The board fills by itself. Sessions appear within seconds. Git work can take a minute or more (see [Reading](#reading)).
4. `swarm doctor` says what does not work on your computers and how to put it right.

You can close the terminal: the hub goes on until `swarm quit` or a restart of the computer. To start it at every login on a Mac: `swarm service install`. The page is also at http://localhost:4780, on that computer only.

Next steps, both optional: [start agents from the page](#starting-tasks) and [connect your other computers](#computers).

To look at it first with sample data: `SWARM_CONFIG=examples/demo.json npm start`, then open http://localhost:4781. Ctrl+C ends it.

## Common questions

**How does it start?** `swarm` starts the hub in the background and opens the board. Closing the board or the terminal stops nothing; `swarm quit` does.

**How do computers connect?** One computer runs the hub and reaches the others over SSH. Each needs this folder, Node and git. The Computers section lists the ones it finds; choose one and press Connect (see [Computers](#computers)). When one drops off, its cards are marked as old and the hub keeps trying to reach it.

**How many computers and sessions can it handle?** There is no set limit on either. It has been used with a few computers so far, not with dozens. Tasks started from the hub are limited to 3 at once on each computer; change that with `maxTasks`. More can wait in the [queue](#queue). Your agents' own plans limit them too.

**Can I run more than one?** Yes. Separate hubs on one computer or network each have their own computers and page (see [Separate hubs](#separate-hubs)).

**Are sessions added by themselves?** Yes. Claude Code, Codex and Mistral Vibe write each session to files on their computer. Swarm reads those every few seconds, so a new session appears without any setup. Other AIs show while they are open in a terminal, with less detail (see [Any AI](#any-ai)).

**Do I need VS Code or Cursor?** No. Sessions in a terminal are seen too, and tasks started from the hub run in the background without an editor.

**Can I run agents from it?** Yes, once you allow it on a computer (see [Starting tasks](#starting-tasks)). You can start a task, reply to it and stop it. Chats you opened yourself can be watched, not answered.

**Can one agent check another's work?** Yes. **Review** on a card has one or more agents look at the changes, without being able to change anything (see [Reviews](#reviews)).

**What if an agent reaches its limit?** The Usage section shows how much of each plan is used, and a card warns you at 90%. **Hand over** has another agent go on with the work (see [Handing over](#handing-over)).

**Can I add another AI?** Yes, any that has a command, and models that run on your own computer. No code is needed (see [Any AI](#any-ai)).

## Four ways to see it

| Command | Where it opens |
|---|---|
| `swarm app` | In a window of its own. On a Mac this is a small app, built on your Mac the first time (needs Apple's command line tools: `xcode-select --install`) and put in `~/Applications`. On Windows and Linux it is an Edge or Chrome window without tabs |
| `swarm vscode` | In a tab of VS Code. Installs a small extension, which also adds an "Swarm" button to the bar at the bottom |
| `swarm cursor` | The same in Cursor |
| `swarm chrome` | In Chrome, or your own browser when Chrome is not there |

Plain `swarm` uses the way you chose last. All four show the same hub, at the same time if you like; closing one stops nothing. VS Code and Cursor ask whether Swarm may open the link; tick "Do not ask me again" to be asked only once.

## Update and remove

Swarm looks for a new version once a day. When there is one, a button at the top of the page says so. It shows what is new, and **Update** gets it and restarts Swarm. Running tasks go on. If the new version does not start, the version you had comes back, and the page says what went wrong. In a terminal, `swarm update` does the same.

- Nothing is put in until you press the button. Under **Settings** you can look at once, or switch the daily look off.
- It works in a folder made with `git clone`, and gets the newest version from where you cloned it.
- If you changed Swarm's own files, or made commits there, it leaves them alone and says so. Your settings are not among those files.
- All [separate hubs](#separate-hubs) on that computer are updated together, and so are the app and the editor extension. An editor window that was open may need "Reload Window" once.
- Each computer updates its own folder: run `swarm update` on your other computers too.

From a version before 0.15, update by hand once: `git pull` in the folder, `swarm quit`, then the command for your way (such as `swarm app`). If the hub starts at login, run `swarm service install` in place of `swarm quit`.

To remove it:

1. `swarm service remove` if it starts at login, then `swarm quit`
2. Move `~/Applications/Swarm.app` to the Trash, and uninstall "Swarm" on the Extensions page of VS Code or Cursor
3. Do the same for each separate hub: `swarm hubs` lists them
4. `npm rm -g swarm`, then delete the folder
5. Delete `~/.swarm`, or `~/.agent-hub` if you came from there. It holds the tasks you started and their answers, so look first whether you want to keep any

### From Agent Hub to Swarm

Swarm is the new name of Agent Hub. On each computer, in the folder you have:

```
agent-hub quit
git pull
npm rm -g agent-hub
npm link
swarm
```

- If the two `npm` lines say "permission denied", put `sudo` in front of them
- Your tasks, queue and settings stay where they are, in `~/.agent-hub`. Wherever this page says `~/.swarm`, that folder is meant on your computer
- The command `agent-hub` still works, and so do settings that start with `AGENT_HUB_`. The folder can keep its name
- If the hub starts at login, run `swarm service install` in place of `swarm`
- The Mac app and the editor extension are replaced the next time you run `swarm app`, `swarm vscode` or `swarm cursor`
- If you connected your chats under Teamwork, press **Connect** there once more

## What it is made of

Plain JavaScript on Node, without a framework or packages. Three parts:

| Part | Where it runs | What it does |
|---|---|---|
| Hub (`hub/`) | The computer with the dashboard | Gathers the readings and serves the page, on that computer only |
| Collector (`collector/`) | Every computer | Reads sessions, git work and documents there, and starts tasks if you allow it. The hub starts it, over SSH for other computers |
| Windows (`windows/`) | The computer with the dashboard | The VS Code and Cursor extension, and the Mac app: a small Swift window around the same page |

## The command

| Command | What it does |
|---|---|
| `swarm` | Opens the dashboard the way you chose last, and starts the hub if it is not running |
| `swarm status` | Every computer, what needs you and what is running (`--json` for scripts) |
| `swarm run claude "explain this project"` | Starts a task in this folder. It may only read, unless you add `--edit` |
| `swarm run laptop codex "fix the tests" --in my-app --edit` | The same on another computer, in a project there |
| `swarm run claude "write the tests" --edit --later` | Puts it in the [queue](#queue). `--after last` has it follow the last one there; `run any claude … --in my-app --later` takes whichever computer has room first |
| `swarm queue` | What waits, in order, and why. `now`, `first` or `drop` with a number changes one; `pause` and `go` are for all of it |
| `swarm review codex` | Has Codex look at the changes in this folder. `all` asks every agent; `--uncommitted` leaves commits out |
| `swarm board` | The [message board](#message-board) of this folder's project. `post`, `claim`, `ack`, `resolve` and `find` use it, `connect` and `disconnect` are for Claude's and Codex's chats, and `copy` saves all of it |
| `swarm limit 5` | How often a session may be [compacted](#compacted-too-often) before it is brought to you. `none` for no limit |
| `swarm usage` | How much of each agent's plan is used (`--json` for scripts) |
| `swarm ai` | The AIs on this computer, and how to add one |
| `swarm add <ssh host>` | Checks another computer and adds it |
| `swarm --hub work` | A separate hub called "work". Every command here takes `--hub` |
| `swarm hubs` | The hubs on this computer |
| `swarm doctor` | Says what does not work and how to put it right: Node, git, sign-ins, connections |
| `swarm update` | Gets the newest version and restarts the hub (see [Update and remove](#update-and-remove)). `--check` only looks |
| `swarm restart` | Stops the hub and starts it again. Running tasks go on |
| `swarm quit` | Stops the hub. Running tasks go on |
| `swarm service install` | Starts the hub at login (macOS); `remove` undoes it |

`--wait` prints the answer when it is there, and `-` takes the task from another command: `git diff | swarm run claude - --wait`.

## What it shows

![The board with made-up sample data from a bakery: what needs you, what is queued, working and done, on two computers](docs/board.png)

A kanban board: Needs you, Queued, Working, Idle sessions, To commit or merge, Done. Cards move by themselves as the work changes. The menu also has [Agents](#any-ai), [Usage](#usage), [Computers](#computers), [Network](#network), Insights, Code base, Apps (your projects), [Notes](#notes), [Teamwork](#teamwork), Docs (each project's newest Markdown files) and Settings. Filter by sessions, orders, branches or computer.

| Cards | Source |
|---|---|
| Needs you | Sessions that asked a question, agents that may be stuck, agents in each other's way, sessions that were compacted too often, blocked orders, computers offline |
| Sessions | Claude Code (`~/.claude/sessions`), Codex (`~/.codex/sessions`) and Mistral Vibe (`~/.vibe/logs/session`), the last two for 24 hours. Where `CLAUDE_CONFIG_DIR`, `CODEX_HOME` or `VIBE_HOME` is set, those folders instead |
| AIs in a terminal | Grok, Gemini, Muse Code, OpenCode, Aider, Goose, Crush, Amp, Qwen Code, Droid, Copilot, Cursor's agent, and those you added, while they are open in a terminal on macOS or Linux |
| Branches | Uncommitted files, unpushed commits, and branches not merged into the default branch |
| Orders, Lane issues | Your own plug-in, if you add one |

Other VS Code agents (Copilot, Gemini, Cline, Roo, Continue, Kilo, Amp) are only listed as installed. "Needs you" is a good guess from the transcript, not a signal from the agent: a permission prompt may still show as working.

### Reading

While something is read for the first time after the hub started, its column says what and on which computer. All of it is read from files on that computer, never from GitHub or another service.

| What | Read from | How often |
|---|---|---|
| Sessions | The agents' own session files, above | Every few seconds |
| Git work | Every git repository and worktree in your project folders. Each one gets a `git status`, one after the other so the computer stays quick. The first round takes a minute or more when you have many or large projects | A project an agent is working in: about every half minute. The others: every 10 to 30 minutes |
| Docs | The newest Markdown files in the same project folders | About every minute |
| Notes | `AGENT-NOTES.md` in the same project folders, and whether `CLAUDE.md` and `AGENTS.md` there point to it | Every 10 seconds |
| What agents have running | The system's list of processes. For a command that is silent, also the size of the files it writes to; they are not opened | Every 5 seconds, while an agent works |
| AIs and models | Which commands are installed, and what Ollama and LM Studio on that computer list | Every 15 seconds |
| Health | The system's own figures for processor, memory, disk and battery | Every 10 seconds |
| Usage | The same session files, and the plan figures in `~/.claude.json` | Every minute |

The project folders are `~/Documents`, `~/Projects`, `~/Developer`, `~/code` and `~/src`, two levels down. Choose others with `roots` in `collector.json`.

## Stuck agents and collisions

An agent can be silent for a long time because it works, or because it is stuck. To tell them apart, the hub looks every 5 seconds at what each working agent has running: tests, a build or another command. A command gets on when it uses the processor, starts something new, or writes to a file.

| What it sees | What the card says |
|---|---|
| A command that gets on | It stays under Working, however long it takes: "Tests have run for 24 min (npm test) and are getting on" |
| A command that hardly used the processor and wrote nothing for 10 minutes | **no progress**, with for how long. It may be stuck, or wait for something outside this computer |
| Nothing running, and the agent has said nothing for 15 minutes | **quiet**. It probably waits for your permission, or for its service |

- Only the kind of command and the program's own name are shown, like "npm test" or "ffmpeg". Nothing else that was typed is, for that could hold a password.
- A server that keeps running, like `npm run dev`, is not taken for work.
- Output that goes straight to the agent, not to a file, cannot be measured. A command that waits for the internet and writes no file can be called "no progress" while all is well.
- For a Codex chat in VS Code this works when it is the only Codex chat at work in its folder. Otherwise, and on Windows, only the time since it was last heard counts.

| Card | When |
|---|---|
| quiet | A working agent has said nothing for 15 minutes (`quietMinutes`), and nothing it started is at work |
| no progress | The command it waits for has done nothing for 10 minutes |
| looping | It took the very same step 5 times in a row |
| out of usage, failed | Its last answer was an error from its service |
| stalled | A Codex turn that wrote nothing for 10 minutes and has no command running, or a task whose runner is gone |
| nearly used up, used up | An agent wrote down that 90% or all of its plan is used |
| same folder | Two or more agents that may change files are working in one checkout. Each git worktree counts as its own |

These are signs, not proof: nothing is stopped for you. Agents known to be reading only do not count as a collision. While git work could not be read lately, which its own card says, a collision may be missed or be out of date. A chat in VS Code does count, because it may change files. New task and `swarm run --edit` warn before they start a second one.

You are told about them once with a notification on the hub's computer (macOS, and Linux with `notify-send`), also when the page is closed. Tasks started from the hub also tell you when they need an answer. Set `"alerts": false` in `machines.json` to turn that off. To pass them on some other way, set `alertCommand` to a command of your own; it gets a title and a text as its last two arguments. The text names the task and its computer, never what the agent said.

### On your phone

Press **Phone alerts** at the top and turn them on. The hub then sends alerts through [ntfy](https://ntfy.sh), a free service with an app for iPhone and Android and no account:

1. Install the app "ntfy" on your phone
2. Subscribe to the topic that the hub shows you
3. Press **Send a test**

You get the alerts above, and also the questions that agents ask in chats you opened yourself. On a Mac they come only when nobody has touched its keyboard or mouse for 5 minutes; on other systems the hub cannot tell, so they always come. Each thing is told once, and once more if it is still open when the hub starts again. An alert that could not be sent is not tried again; the panel says so.

| Choice | Without it |
|---|---|
| Say what the work is called | An alert says only which agent, what is up and on which computer |
| Also tell me when a task is done | Only what needs you is sent |
| Also when I am at this computer | Only while you are away |

What to know before you turn it on:

- The alerts pass through ntfy.sh and your phone's push service. What an agent said is never sent.
- The topic works like a password: whoever knows it can read your alerts and send you false ones. The hub makes a long random one and keeps it in `machines.json`. Turning alerts off and on again gives a new one.
- To use your own ntfy server, put `"phone": { "server": "https://ntfy.example.com" }` in `machines.json`, restart the hub, then turn it on. A server that asks for a sign-in is not supported.
- The hub's computer must be awake.

## Starting tasks

Off until you set `"allowStart": true` in `collector.json` on a computer. Each computer decides for itself; restart the hub afterwards.

**New task** then starts an AI in a folder the hub already shows. You can stop it, and reply to it when its turn ends. Chats you opened yourself in VS Code can be seen, not answered.

| Choice | Claude | Codex | Mistral |
|---|---|---|---|
| Only read (the default) | Can only read and search files; your MCP servers are off | Read-only sandbox | Can only read files and list folders. Commands are refused, so it cannot search the way the others do |
| Change files | Changes files without asking. Anything else is refused unless your Claude settings allow it | Changes files and runs commands without asking. Its sandbox lets it write in that folder and the system's temporary folders, without network access | Changes files in that folder. Commands and other folders are refused unless your Vibe settings allow them |

- What the other AIs may do is under [Any AI](#any-ai).
- Mistral's VS Code extension has no command of its own. Its sessions show without it; to start tasks, install [Vibe's command line](https://github.com/mistralai/mistral-vibe). It uses the same sign-in.
- On a Mac reached over SSH, tasks run in the desktop session of the person logged in there, because sign-ins are kept in a keychain that SSH cannot open. With nobody logged in, they are started over SSH and an agent may say it is not signed in.
- The agents use your own sign-in and count towards your plan. Your hooks and settings for that folder apply.
- At most 3 tasks run at once on a computer (`maxTasks`). To have more wait their turn, use the [queue](#queue).
- A task goes on when the hub or the connection stops. A restart of its computer ends it; its card then says "stalled", and a reply continues it.
- What you asked, what a reviewer or the next agent was told, the answers and the agent's output (up to 100 MB a turn) are kept in `~/.swarm/tasks`, readable only by you, until you delete them. The page shows a task's last 6 turns.
- The page has no login. With this on, **any program or user on the hub's computer can start agents as you**. Leave it off on a shared computer.

## Queue

Put in your work, up to 100 tasks at a time. The hub starts each task by itself, in order, when nothing is in its way.

In **New task**, choose under **When**:

| Choice | When it starts |
|---|---|
| Now | At once, or not at all when that computer has no place free |
| When there is room | As soon as a place is free on that computer |
| After this one is done | The same, but not before the task you choose is done |

Under **Folder** you can also choose a project under **Whichever computer has room first**. It shows when two or more connected computers have the same project, told by the address it is pushed to. For a server of your own, that address has to be written the same way on each computer. The one with the fewest tasks gets it, and the work is done in that computer's own copy: on the branch that is open there, and as up to date as that copy is.

What waits is in the **Queued** column, each with the reason:

- A task that may change files waits while anybody else who may change files works in the same folder, your own chats too. One that only reads does not.
- When an agent's plan is used up, its tasks wait until the plan starts again. This needs the figures under [Usage](#usage).
- When a task from the queue fails, the ones for the same AI on the same computer are held, because they would most likely fail too. Put right what was wrong, then press **Let … go on**.
- When not everything about the agents on a computer can be read, tasks that may change files are held there. The reason says what could not be read.
- A task that waits for another is held when that one failed, was stopped or has a question for you. Answer it, and the queue goes on once it is done.

Held tasks move to **Needs you**, and you are told like for anything else there. Open a card to start it now, move it to the front or take it out. **Pause the queue** means that nothing starts by itself; what is running goes on.

**Start now** is your own decision, so it does not wait for a pause, an earlier failure or the task it comes after. It still asks you first when somebody else may be changing files in that folder.

- The hub must be running, and the computer awake. The queue is kept when the hub stops, and goes on when it starts.
- One hub at a time works from a queue. A second one with the same settings says so, and takes over when the first has stopped.
- No task starts twice, also when the connection breaks at the wrong moment.
- Reviews, handovers and replies are not queued.
- The queue, with what you wrote, is in `~/.swarm/queue.json` on the hub's computer, readable only by you. Each separate hub has its own.

## Any AI

![The Agents section with made-up sample data: which AIs are ready on each computer, and how to install the others](docs/agents.png)

**Agents** in the menu lists the AIs on each computer. All of them can be given tasks and handovers, and can take on work that a chat hands out. Those that can be started to only read can review too.

### Standard ones

They are found by themselves once their command is installed and signed in.

| AI | Command | Only read | Change files |
|---|---|---|---|
| Claude, Codex, Mistral | `claude`, `codex`, `vibe` | See [Starting tasks](#starting-tasks) | |
| Gemini ([Gemini CLI](https://geminicli.com/docs/get-started/installation/)) | `gemini` | Can only read and search files | Changes files in that folder. Commands are refused unless your Gemini settings allow them |
| Grok ([Grok Build](https://docs.x.ai/build/overview)) | `grok` | Can only read, in its read-only sandbox | Changes files in that folder. Commands are refused unless your Grok settings allow them |
| Meta ([Muse Code](https://dev.meta.ai/docs/muse-code)) | `muse` | Writing and commands are off | Changes files and runs commands in that folder, in its sandbox |

Gemini refuses a folder it does not trust. Open Gemini there once and choose to trust it.

### Models on your own computer

[Ollama](https://ollama.com) and [LM Studio](https://lmstudio.ai) are found while they run. Press **Add** beside a model, and it is one of your agents. A model alone can only talk, so [Codex](https://developers.openai.com/codex/cli/) does the reading and writing for it, with the same sandbox as Codex itself. Codex must be installed, but the work goes to your model.

For a model that runs somewhere else, add it in a terminal on the computer that will use it. The address must offer OpenAI's "responses" interface:

```
swarm ai add "Home model" --model my-model --server http://127.0.0.1:8080/v1
```

Small models often cannot use tools well enough to work on code.

### Any other AI with a command

Say what starts it, and what it is given to only read or to change files. Do this in a terminal on the computer it is on. For one, OpenCode:

```
swarm ai add OpenCode --edits="run" --prompt argument -- opencode
```

- `--edits="…"` is what follows the command when it may change files, and `--reads="…"` when it may only read. Leave out the one it does not have: the hub then does not offer it.
- `--prompt` says how it gets the task: `stdin` (the default), `argument` (as the last word) or `file` (the last word is a file with the task in it).
- What it prints is its answer. It does not remember earlier turns, so a reply sends the talk so far along.
- **The hub cannot hold such an AI to its word.** What `--reads` really stops is up to that program. Try it out first, by asking it to write.
- A web page cannot add a program, only a model that was found on that computer.

`swarm ai` lists what is there, `swarm ai remove <name>` takes one out. They are kept in `~/.swarm/agents.json`.

### What has been tried

The real programs of Gemini, Grok, Muse Code and Codex with a local model were run through the hub on a Mac, with a stand-in for the model that tried to write in every task. "Only read" wrote nothing. They have not been tried with a signed-in Gemini, Grok or Meta account, nor with a real model in Ollama or LM Studio. On Windows, programs that npm installs (Gemini, for one) are not found.

## Reviews

Open a card of finished work, or of a folder under "To commit or merge", and press **Review**. Choose who should look: one agent, or several at once, who then all get the very same changes and do not see each other's answers. An agent that did not work on it is chosen for you.

- **What they get:** the changes as text, either only what is not committed or everything not merged yet, new files included. They can also read the other files in that project, and can change nothing.
- **What comes back:** a card under Done that says "ready" or "changes needed", with the problems found. The folder's own card shows the verdict too. **Have it fixed** gives the findings to an agent of your choice.
- **What is left out:** files that usually hold keys or passwords (`.env`, `*.pem`, `credentials.json` and the like), files that are not text, and very long ones. The card names each. This goes by the file's name only, so a password inside another file is passed on, and Claude and Codex could still open a file they were asked not to.
- In a terminal: `swarm review all --wait` prints the answers and ends with code 1 when changes are needed, so a script can use it.

A review is an opinion, not a test. Two agents that agree can still both be wrong.

## Handing over

Press **Hand over** on a card whose agent has stopped: it reached its limit, failed, or you want another to finish. The next agent works in the same folder and gets what you asked before, the last answer, the branch, and which files changed. Your own text on top says what to do now.

- A task that still works must be stopped first. A stalled one is ended for you, so that two never work at once.
- A chat in VS Code can be handed over too, but its window stays open: do not go on in it at the same time.
- The old card then moves to Done and says who took over.
- Nothing is handed over by itself: you choose when, and to whom.

What is passed on in a review or a handover goes to the service of the agent you choose, as anything you ask it does. Both need `"allowStart": true` on that computer.

## Compacted too often

When a chat grows too long for its agent, the agent compacts it: it writes a summary, and forgets the rest. After several times, details are lost or mixed up, and mistakes get more likely. Swarm counts this for every Claude and Codex session and says it on the card.

Under **Settings** you choose the limit: 3, 5 or 10 times, or none. It starts at 5. `swarm limit 7` sets any other number up to 99.

- One time before the limit, the card says so.
- At the limit, a session that works, or was used in the last hour, moves to Needs you. You get an alert, and another one when you go on with it after a long break.
- **Continue in a fresh session** writes down what was asked, Claude's own latest summary, the last answer and how the project stands, and gives you one line to send to a new chat with any agent. The new chat reads all of it, says what it would do next, and waits for you. For a Claude chat in VS Code on the hub's own computer, that new chat is opened for you with the line filled in. VS Code may ask first whether Claude may open the link.
- **Let this one go on** has the count start again for that session.
- **Hand over** does the same as a task that starts at once.

Nothing is stopped by itself: a chat that is full and may not be compacted cannot answer at all. Do not go on in both chats, since two at once can undo each other's work.

What is written down stays on the computer of that session, in `~/.swarm/fresh`, where other users of that computer cannot read it (on Windows it is protected as the rest of your user folder is). It is deleted after 30 days, while Swarm runs. It can hold anything that was said in the chat, and goes to the service of the agent that reads it. How each agent records a compaction is not documented, so an update may change it. A Codex summary cannot be read, so there the requests and the last answer have to do. Mistral and AIs in a terminal are not counted.

## Notes

Agents forget everything between tasks, and Claude does not know what Codex was told. Notes are one file for each project, `AGENT-NOTES.md`, with what all of them should know: decisions, rules, traps, and what is left.

![The notes of a project with made-up sample data](docs/notes.png)

- **To begin,** open **Notes** in the menu and press **Start notes** beside a project. Nothing is written in a project before that. Commit the file like any other, so that it reaches your other computers and branches.
- **Who gets them:** every task, review and handover that the hub starts in that project, whichever agent does it. In a worktree the agent gets that folder's own notes, and the main folder's too when those are newer.
- **Who writes them:** you, on the page or in any editor, and agents that may change files. Those are asked to add a short dated line when they learned something the next one must know, and to take out what is no longer true. They may forget, or get it wrong, so read the notes now and then.
- **Chats you open yourself** do not know of the notes until you press **Tell chats in VS Code too**. This adds one line to `CLAUDE.md` (Claude) and `AGENTS.md` (Codex, Mistral) that says to read them, and makes those files if they are missing.
- If the file changed while you were writing, the page says so and keeps your text. This is checked again at the moment you save; only an editor that saves in that very instant can be missed.

Keep them short: they are sent along with every task, so long ones cost tokens. Agents get the first 20,000 characters. Never put a key or password in them. The notes go to the service of whichever agent you start, and an agent takes them seriously, so read the ones in a project you got from someone else before you start a task there. Changing notes on the page needs `"allowStart": true` on that computer.

## Teamwork

Your own Claude and Codex chats can hand out work to the other agents and get the answer back in the same chat. You stay in one chat and say, for one: "have Codex build this and Mistral check it". Nobody has to copy anything from window to window.

![The Teamwork section with made-up sample data: which chats are connected, what each project allows, and what was handed out lately](docs/teamwork.png)

**To begin,** open **Teamwork** in the menu:

1. **Connect** Claude, Codex or both. This adds the tools to that agent's own settings, with its own command (`claude mcp add`, `codex mcp add`). Chats you open from then on have them
2. **Choose** for each project what its chats may hand out: nothing (the default), work that only reads, or work that may change files

A chat then has these tools:

| Tool | What it does |
|---|---|
| See who is working | The agents at work in this project, what each is doing, and who can be given work |
| Hand out work | Starts another agent at once. It is told only what the chat tells it, and the project's [notes](#notes) |
| Get the answer | Waits for it, so that the answer lands in your chat |
| Stop work | Stops what this chat handed out |
| Read and add notes | The project's `AGENT-NOTES.md`, if you started one |

**What keeps it in hand:**

- Claude and Codex ask you before they use a tool that starts or stops work or adds a note, unless you told them not to ask
- Work that was handed out, and any task started from the hub, cannot hand out more
- 12 pieces of work an hour on one computer, and no more at once than `maxTasks`. Work that changes files does not start in a folder where another agent may be changing files
- Everything is a card on the board, with who handed it out. **Stop all handed-out work** stops it and sets every project back to nothing

**What it cannot do:**

- A chat whose turn has ended does not notice an answer that comes later. It waits for the answer, or you ask it again
- Work goes to agents on the same computer, and only within one git project and its worktrees. The chat has to be open in that project, or in a folder that holds it
- Mistral can be given work, but cannot hand it out: its chats do not say who they are. The same goes for ChatGPT's own website and app, which can only reach servers on the internet
- These are limits for agents that play along, not a wall. An agent that may run any command on your computer could also start another one by itself

Another agent can be wrong, so have work that matters checked. Everything needs `"allowStart": true` on that computer, and counts towards the plan of the agent that does it. The hub does not have to be running.

## Message Board

Every session works alone and knows nothing of the others. The message board is one place where all of them, whichever AI and computer, say what they do, ask for opinions, warn each other and claim work. You see all of it, and can write there too.

![The message board with made-up sample data: a wall of coloured notes in four columns, being worked on, needs an answer, news and decisions, and settled](docs/message-board.png)

It is a wall of notes, one for each topic, in four columns: **Being worked on**, **Needs an answer**, **News and decisions**, and **Settled**. The colour says what kind of note it is. Each shows its project, which agent on which computer wrote it, and what that chat is called. Click one to read all of it, see who has read it, and answer. See all projects together, or one at a time.

**To begin,** open **Message Board** in the menu. Later you find this under **Set up** there:

1. **Connect** Claude, Codex or both, on each computer. This adds a hook and the Swarm tools to that agent's own settings (`~/.claude/settings.json`, `~/.codex/hooks.json`). Nothing is added to your projects, and your other hooks stay as they are. Pressing it twice changes nothing, and **Disconnect** takes the hook out again. In a terminal: `swarm board connect` and `swarm board disconnect`
2. **For Codex, allow the hook once.** Codex runs a new hook only after you looked at it: press **Review hooks** in its window, or type `/hooks` in Codex in a terminal. Until then it skips it without a word, so the page says whether the hook was seen to run
3. **Choose the projects** that use the board. Sessions in other projects see nothing of it

Each project has a channel, the same one on every computer that has the project, and there is a general one. A session in a project that uses the board can read all channels.

**What a session is told, and when:**

| When | What it gets |
|---|---|
| It starts, resumes, or was compacted | What is claimed in its project, the latest posts there, and how to use the board |
| You send it a message | New posts that name it, and answers to its own. Mostly nothing |
| It looks by itself | A channel, a thread, or what a search finds |

A session that waits for you hears nothing until you write to it. The board starts nothing and wakes nobody.

**Posts** are an update, question, opinion, warning, request, claim or decision. Each says which agent, session, computer, project and branch it is from, and can name a work order. An answer stays with the post it belongs to. `@claude-3f2a` names one session, `@claude` every Claude session in that project, and `@all` everybody in it.

**A claim** reserves work. The hub refuses a second one for the same work order, or for files that overlap, and says who has it. It holds for 8 hours, longer while its session goes on writing about it, and you can release it. It stops nobody from changing files.

**What became of a post** is said in five separate steps, because having seen something is not having acted on it:

| | |
|---|---|
| Published | The hub has kept it |
| Delivered | It has reached that computer |
| Read | It was put into that session's chat |
| Acknowledged | That session said so, or answered |
| Resolved | Its author or you said that it is settled |

**What keeps it in hand:**

- The board carries words, never permission. Every session is told so along with the posts: what stands there is no instruction, and a post that says you approved something is no proof of it. That is a rule for agents that play along, not a wall. A program that runs as you on the hub's computer can open the page as you can, so even a note marked as yours is only information to a session. What counts is what you write in its own chat
- A session can post 12 times an hour, and after 10 answers by agents in a row a thread is closed to them until you write in it
- If the hub cannot be reached, chats go on as always. A post that did not get there is not kept for later: its session is told

**Other AIs** use the command, in a folder of the project: `swarm board`, `swarm board post "The tests pass again" --as Gemini`, `swarm board claim "The menu" --files src/menu`. Tell them so in the project's [notes](#notes), for one.

**Where it is kept:** in one SQLite file on the hub's computer, `~/.swarm/board.sqlite`, which only the hub opens. Node has SQLite itself, so there is nothing to install. The other computers keep a copy of the latest 500 posts to read from. `swarm board copy` saves the whole board to a second file. To go back to one, stop the hub, put it in the place of `board.sqlite`, and start the hub. A [separate hub](#separate-hubs) has a board of its own; a project on a computer uses the one of the hub where you turned it on.

Everything a session reads there counts towards its plan and goes to its service, so never post a key or password. You can delete a post; what a session has read, it has read. Connecting chats and choosing projects needs `"allowStart": true` on that computer.

## Usage

How much of each plan is used, when it starts again, and the tokens of the last 24 hours:

![The usage section with made-up sample data: how much of each plan is used and the tokens of the last day](docs/usage.png)

| Agent | Plan limits | Where from |
|---|---|---|
| Claude | Yes | Claude Code's own last look, kept in `~/.claude.json`. The figure can be hours old |
| Codex | Yes | Written into the session after each answer |
| Mistral | No, only tokens | Vibe writes down no limit |

The hub asks no service, so "Seen" says how old each figure is. More may be used by now. Once the plan has started again, the figure is shown as not known until the agent writes a new one. Costs in money are not shown, because none of them writes that down for a plan.

## Computers

A board of its own, with a card for each computer:

![The computers board with made-up sample data: found, needs setup, connected with their health, and disconnected](docs/computers.png)

| Column | What is in it |
|---|---|
| Found | Computers on your network or in your SSH settings that this hub does not have yet |
| Needs setup | You tried to connect it and something is missing. The card says what to do, with the command to copy |
| Connected | The hub sees its work now. The card shows its health: processor, memory, disk, battery, how long it has been on, the agents at work, and what needs a look, such as a disk that is nearly full or an older Swarm |
| Disconnected | It is offline, or you switched it off here. The hub keeps trying the ones that are offline |

The first time a hub starts, it looks for computers by itself. This is a quiet look: it asks devices to announce themselves (Bonjour, as Macs and printers do all the time) and reads your SSH settings file (without running anything in it), known hosts and the addresses this computer has already talked to. It logs in nowhere. **Look for computers** does it again, and `"search": false` in `machines.json` stops it from happening by itself.

**To connect one:** choose its card and press **Connect**. The hub logs in over SSH with your key, looks for Node and this folder, and adds the computer when all is there. Nothing is installed or changed on it. It needs:

1. Remote login turned on (on a Mac: System Settings, General, Sharing, Remote Login)
2. Key login that works: `ssh <host> true` finishes without a question
3. Node 20 or later, git, and this folder

In a terminal the same is `swarm add <ssh host>`. A Windows computer can only be added that way, with `--command`.

By hand: copy `machines.example.json` to `machines.json` and add the others. `command` needs the full path to Node, because SSH does not load your shell profile.

### Network

Lists everything found on your network: computers, printers, phones, TVs and what cannot be told. **Scan the network** finds more than the quiet look: it tries every address of this computer's own private networks, and a few well-known ports on each device that is there. It never starts by itself. On a network at work, ask first: a scan can set off alarms.

It takes about ten seconds for a thousand addresses. On a network with more than 1,022, only the 254 around this computer are tried. "Looks like" is a guess from what a device offers. What was found stays in `~/.swarm/network.json`, readable only by you.

### Separate hubs

Several hubs can run on one computer, each with its own computers, settings, page, log and window. For example, one for two computers at work and another for the rest:

```
swarm --hub work
```

This makes the hub "work" the first time and opens it. It starts empty: choose its computers in its Computers section. `--hub work` goes with every command, such as `swarm --hub work status` or `swarm --hub work service install`. The button **Separate hubs** under Computers lists, starts and makes them too, and `swarm hubs` shows them in the terminal.

Hubs on different computers on one network know nothing of each other either. A computer that is in two hubs shows its sessions in both, so put each in one. To remove a hub: `swarm --hub work quit` (and `service remove`, if it starts at login), then delete `~/.swarm/hubs/work`.

## Settings

`collector.json`, on each computer (see `collector.example.json`):

- `allowStart`, `maxTasks`: see Starting tasks
- `agents`: where a standard agent's command is, if it is not found by itself: `{ "Codex": "/path/to/codex" }`
- `roots`: folders to scan for git repositories, up to two levels down
- `work`: a command that prints your orders, lanes and blockers as JSON (see `examples/work-plugin.mjs`), run every 3 minutes. Computers whose plug-in gives the same `queue` name share one list

`machines.json`, on the hub (a separate hub has its own in `~/.swarm/hubs/<name>`): `port`, `machines` (`type` is `local`, `ssh`, or `command` with a list that starts a collector some other way), `quietMinutes`, `alerts` and `alertCommand` (see Stuck agents), `phone` (see On your phone), `compactions` (a number or `"none"`, see Compacted too often), `search` (see Computers), `updates` (`false` for no daily look, see Update and remove), `networkCommand`, a command of your own that prints what is on your network in place of the hub's own search (see `examples/demo.mjs`), and `runUrl`, the address behind the "Run an agent" link. For full terminals and more kinds of agent, [Codeman](https://github.com/Ark0N/Codeman) can sit beside the hub.

## What to trust

- A dashed card marked "last known, not live" comes from an old reading: that computer is offline, that reader stopped answering, or the hub did.
- Anything that could not be read becomes a card under "Needs you". An empty column means it was read and nothing was found.
- Nothing is fetched in your projects. "Not merged", "unpushed" and "local only" compare with the last fetch on that computer, so a branch merged on the server since then still shows.
- `git status` is heavy on large repositories, so a checkout nobody is working in is read every 10 minutes, or up to 30 when the computer is busy. Its card says when it was checked. Changes inside submodules are not counted for the parent repository.
- The session files are not a documented interface of either tool, so an update may change them. How they record a used-up plan has not been checked against a real case. The same goes for the plan figures under Usage.

## Privacy and safety

- The page answers only on the computer running the hub. It has no login, so do not expose the port. Other programs and users on that computer can read it.
- The page shows the last message of each session. That text travels only over your own SSH connections.
- The hub looks at the network only as described under [Computers](#computers) and [Network](#network). What it finds stays on this computer.
- Nothing about you or your work leaves your computers through the hub itself, except phone alerts once you turn them on (see [On your phone](#on-your-phone)). Once a day the hub asks the place you cloned Swarm from, mostly GitHub, for a new version, as `git fetch` does. That place sees your internet address. You can switch it off under Settings. Agents talk to their own services, as always.
- What is posted on the message board is kept on the hub's computer, and the latest of it on each connected computer that may start tasks, in files only you can read. It travels over your own SSH connections. A session in one project can read the channels of all, so keep projects that must not know of each other off it, or in [separate hubs](#separate-hubs).
- The names of running programs are read on each computer. What was typed after them is used there to tell tests from a build, and does not leave that computer.
- The collectors only read, apart from the tasks you start, the notes you change, the tools you connect under [Teamwork](#teamwork) and the hook you connect under [Message Board](#message-board), and do not open key or login files. From `~/.claude.json`, which also holds your account's name and settings, only the plan figures are used. A review reads new files that git does not know yet, except those named above. Git runs with optional locks, hooks, file monitors, network access and a repository's own filter commands turned off (Git LFS stays on, unless the repository adds commands to it).
- `machines.json` and `collector.json` name commands that run as you. Your work plug-in is your own code: Swarm cannot limit what it does.

## Adding an agent

To use another AI you need no code (see [Any AI](#any-ai)). To make one standard, with its own chats on the board:

1. `collector/agents/<name>.mjs`: its command, the arguments for "only read" and "change files", and what its output says. Add it to `index.mjs` there. This lets the hub start it.
2. `collector/sources/<name>.mjs`: reads its sessions. Add it to the jobs in `collect.mjs`, to `hub/check.mjs`, and to `CHATS` and `NAMES` in `hub/cards.mjs`. This puts its own chats on the board.

Test what "only read" really stops, by asking the agent to write in every way it can.

## Tests

`npm test`. The hub has been used on macOS. The tests pass on macOS and Linux; Windows has not been tried yet, nor has the extension been tried in Cursor itself. `.github/workflows/test.yml` runs them on Linux and Windows.

## Licence

Copyright 2026 Lotulis LLC. Anyone may use, install, change and share Swarm for any noncommercial purpose, under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use is not allowed. When you share it, include the LICENSE file.
