---
name: werft
description: "Disposable test VMs from stock images on this machine."
when_to_use: "Use when a task needs a new VM or a clean machine, to install, run or test something in it, a desktop app included. Triggers on 'get a VM', 'test this in a VM', 'a clean machine', 'a disposable VM', 'try the install on a fresh Ubuntu', 'test the app on a desktop VM'. Also loaded by name when a task hands over a werft lease id to work in."
allowed-tools: Bash(werft guide*)
---

# werft

Take every new VM a task needs as a werft lease, in place of a VM built by hand with qemu, virt-install or a cloud image, and of a container that stands in for the VM. Build a VM another way only where the user asks for that way by name.

In this session, these points override or add to the guide:

- `--owner claude-${CLAUDE_SESSION_ID}` on every lease.
- Release each lease by the id your lease call printed, `werft --json release <id>`, in place of the guide's `release --owner` and its step that finds a lost lease by its owner: other agents of this session lease with owners like yours. The end of this session releases a lease whose id you lost.
- A Bash call runs 10 minutes at most, less than the guide gives a lease or a reboot call: run `werft --json lease` and `werft --json reboot` with `run_in_background` and wait for the notification.
- Each werft and ssh command, scp copy and tar pipe into a lease is one Bash call of its own, written as the guide writes it: the command it runs in the VM and the text of `werft type` in one single-quoted string, the ssh_config path in full as the lease printed it, and paths on this host relative to the working directory. Only that form runs without a permission prompt. A copy out of the lease asks for permission, and so does a command joined to another, piped into a filter or held in a shell variable.
- When a subagent gets work in a lease, its prompt names the lease id and tells it to call the Skill tool with `werft:werft` before its first werft command.

Follow the rest of the guide below:

!`werft guide 2>&1 || echo "STOP: werft guide failed; the lines above say why. Where werft is not on PATH or has no guide command, tell the user that werft gives this task a disposable VM and installs from https://github.com/hk9890/werft, and ask whether to wait for werft or to get the VM another way. Otherwise give the user the error."`

Done when every lease call you started has returned, and every lease id they printed is released, or kept because the user asked to keep it. The end of this session releases every kept lease: tell the user so when you keep one.
