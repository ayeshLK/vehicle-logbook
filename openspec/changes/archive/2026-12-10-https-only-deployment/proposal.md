# Proposal

## Why

The deployment is meant to be HTTPS by default, but it is not quite that today. A plain-HTTP port is published on the host for convenience, the agent endpoint is documented over plain HTTP, and the application sits on Docker's default network where any other container can reach it. For a record of personal and vehicle data that agents can also change, TLS should be the only way in from outside the container network, in every mode we call a deployment, and the agent endpoint should be no exception.

## What Changes

- Publish only the TLS port. Remove the plain-HTTP port (`127.0.0.1:3000`) from both compose files. Plain HTTP exists only on the private Docker network between the TLS proxy and the application.
- Put the application on an internal-only network shared with the proxy, so no other container can reach it and it has no outbound access. The proxy joins a second network for the published port.
- Serve the web screens, the API and the agent endpoint (`/mcp`) only through the TLS port. The agent endpoint keeps its bearer token; TLS is added to it, not substituted for it. No client certificates.
- Give the deployment a default name, `logbook.home.arpa`, resolved on the host computer by a hosts-file entry. The name goes into the proxy's certificate and the application's host allow-list through one setting. The TLS port defaults to 8443 and stays configurable: 443 would let the address drop the port number, but on the owner's container runtime it is already taken by the runtime's own Kubernetes ingress, so it cannot be the default.
- Document how browsers and agent hosts come to trust the proxy's local certificate authority, how to export its root, and how other devices obtain the name.
- Move everything that talked to the plain port to the TLS address: the README and guides, the agent smoke script, the CI and release health checks.
- **BREAKING**: the plain-HTTP port is gone, so the address people use and any agent configuration pointing at `http://127.0.0.1:3000/mcp` must change to the TLS address. Acceptable because the project is 0.x and has no users yet.
- Running outside Docker (`npm start`, the demo, the development server) is unchanged: plain HTTP bound to the loopback address, documented as for development only.

Out of scope: a real-domain mode with a publicly trusted certificate, Tailscale, container hardening beyond network isolation (read-only filesystem, dropped capabilities, resource limits), off-host backups, and TLS inside the application itself. These are separate changes.

## Capabilities

### New Capabilities
- `deployment-transport`: how the deployed application is reachable: which ports are published, that outside the container network only TLS is offered, the isolation of the application's network, the default name, TLS for the agent endpoint, and the documented trust steps.

### Modified Capabilities
<!-- None. The agent endpoint's requirement to authenticate calls is unchanged; this change adds a transport requirement in a new capability instead of altering it. -->

## Impact

- `docker-compose.yml` and `docker-compose-dev.yml`: ports, networks, the proxy's configuration and default name, the default TLS port. The existing check that the two files differ only in the image source still applies.
- CI and release workflows: health checks move to the TLS port (trusting or skipping the local certificate, and using `docker compose exec` where simpler).
- `scripts/agent-smoke.mts` and the documentation (README, Docker, agent and usage guides): addresses and trust steps.
- The application code is expected to need little or no change: it already trusts the proxy's forwarded protocol and enforces its host allow-list. The name must be accepted by that allow-list.
- Risks: agent hosts must trust the local certificate authority or be given its root; port 443, which would give a port-free address, can be silently owned by something else on the host (the runtime's own ingress on the owner's machine), so the default is 8443; whoever trusts the root trusts anything that authority signs, so it is for devices the owner controls.
