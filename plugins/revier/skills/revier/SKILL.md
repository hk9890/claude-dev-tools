---
name: revier
description: "revier: other projects on this machine, their agents, and their source."
when_to_use: "Use when a task needs another project on this machine (an app or repo the user names that is not this checkout or a directory in it) or another agent the user runs: its checkout, its agents and their state, starting, prompting or closing one, coordinating agents in several projects, or the projects worked in lately. Triggers on 'revier', 'the agent in <project>', 'start an agent in each of these projects', 'other Claude instances in this project', 'the projects I worked on', 'is the <name> repo on this machine'. Not for subagents this session spawns. ListAgents shows every session, not which agents work in a project."
allowed-tools: Bash(revier guide*), Bash(revier help*), Bash(revier list*), Bash(revier events*), Bash(revier agent --help*), Bash(revier agent new --help*), Bash(revier agent new --no-focus*), Bash(revier agent wait*), Bash(revier agent read*), Bash(revier agent prompt*), Bash(revier agent close*)
---

!`revier guide 2>/dev/null || echo "STOP: this revier is missing or too old for this skill. Tell the user to install or update it from https://github.com/hk9890/revier, and do nothing else with this skill."`
