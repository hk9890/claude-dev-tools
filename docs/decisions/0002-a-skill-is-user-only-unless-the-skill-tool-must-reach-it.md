# 0002: A skill is user-only unless the Skill tool must reach it

Claude Code loads the listing entry of each model-invocable skill into every session that has the
plugin. A user-only skill (`disable-model-invocation: true`) has none: only its slash command starts
it. A skill earns one when a skill or agent loads it by name, or the model must start it unprompted.

Rejected: model invocation only because a request in prose could reach the skill, because its listing
entry costs context in every session, and the model seldom started such a skill on its own.
