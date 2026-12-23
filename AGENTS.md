# HyFloWEB Agent Instructions

- Start with [WEB_API_ROADMAP.md](docs/WEB_API_ROADMAP.md) for delivery priorities, task IDs, API dependencies and status. Keep the shared roadmap identical in HyFloWEB and HyFloAPI.
- Before implementing a WEB task, record its implementation envelope in [WEB_Roadmap_Details.md](docs/WEB_Roadmap_Details.md) and confirm owner selection. Status in the shared roadmap records progress. It does not select a stage.
- Confirm the API dependency and pin the contract to its repository commit. Use the existing WEB workspace and API session behavior. HyFloAPI owns authoritative operational records and authorization. Keep demo fixtures explicit and use synthetic development data.
- Use exact file scope and the approved commit message. Publish on existing `main` with an expected-head guard and no force or pull request. Confirm the applicable [HyFloWEB Build](.github/workflows/build.yml) run for the published SHA and report its observed state.
- Distinguish browser tests using intercepted responses from smoke tests against the running API. Mark a task complete only when its envelope acceptance is evidenced.

## Authorized execution stopping rule — owner approved 2026-12-10

Once an eligible registered implementation is authorized, execute it rather than returning a plan, prerequisite recap or asking for repeated approval. Stop only when (1) the authorized implementation is completed, published and applicable exact-SHA CI has started; (2) a concrete technical blocker is encountered and documented, with the failed operation, evidence, remaining work and recovery path; or (3) a material governance or architectural conflict genuinely requires an owner decision, with the conflicting rules and decision stated explicitly. Task size alone is not a technical blocker. Never claim unfinished work is complete, weaken acceptance, publish incomplete work, or advance automatically. Existing exact-scope, guarded-main and CI gates remain mandatory. If execution is interrupted by an actual platform limit, report the precise observed limitation and preserve completed work where possible; do not invent a blocker. This rule does not authorize bypassing prerequisite CI or executing additional registered stages.

## Frontend source architecture

- Follow [ARCHITECTURE.md](docs/ARCHITECTURE.md) for source ownership and dependency direction in subsequent work. Keep the existing stack and entrypoint; do not extend transitional dependency exceptions or undertake broader architectural remediation without a separately registered scope. Preserve business ownership and all existing governance above.


## Common workspace standard — owner-directed 2026-12-23

Apply [WS-01–WS-90 and the acceptance checklist](docs/WORKSPACE_STANDARD.md) to applicable workspace work. Preserve existing task selection, exact scope, ownership, authorization and acceptance gates. The standard does not select a task or authorize API changes. Keep the standard identical in both repositories.
