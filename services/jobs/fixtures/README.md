# Self-test fixtures

Job definitions the services/jobs and claude-runner self-tests use for scheduling
shapes the core's own modules do not have: an hourly node job, jobs owned by an
external scheduler (a trusted fixed-prompt Claude job and a node job), and a
biweekly job. They are never discovered by the scheduler: `modules/` and the
workspace's `moduleRoots` are the only roots it scans.
