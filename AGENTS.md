# HyFloWEB Agent Instructions

- Start with [WEB_API_ROADMAP.md](docs/WEB_API_ROADMAP.md) for delivery priorities, task IDs, API dependencies and status. Keep the shared roadmap identical in HyFloWEB and HyFloAPI.
- Before implementing a WEB task, record its implementation envelope in [WEB_Roadmap_Details.md](docs/WEB_Roadmap_Details.md) and confirm owner selection. Status in the shared roadmap records progress. It does not select a stage.
- Confirm the API dependency and pin the contract to its repository commit. Use the existing WEB workspace and API session behavior. HyFloAPI owns authoritative operational records and authorization. Keep demo fixtures explicit and use synthetic development data.
- Use exact file scope and the approved commit message. Publish on existing `main` with an expected-head guard and no force or pull request. Confirm the applicable [HyFloWEB Build](.github/workflows/build.yml) run for the published SHA and report its observed state.
- Distinguish browser tests using intercepted responses from smoke tests against the running API. Mark a task complete only when its envelope acceptance is evidenced.
