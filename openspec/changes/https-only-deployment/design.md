# Design

## Context

Today the compose files run two services, the logbook (plain HTTP on 3000) and Caddy (TLS on 443, using its own local certificate authority), on Docker's default network. Caddy proxies to the logbook over that network. Two things stand outside that picture: the logbook's port 3000 is also published on the host's loopback address, and the documentation tells agents to use it. The application itself serves plain HTTP only; it already trusts the proxy's `X-Forwarded-Proto`, refuses plain HTTP for any name other than the loopback names, and checks the `Host` header against an allow-list.

The application refuses to start when extra allowed host names are configured without a sign-in password, because that combination was written to mean "other devices can reach this". See `proposal.md` for the motivation and scope.

## Goals / Non-Goals

**Goals:**
- From outside the container network, the only reachable listener is TLS, in the Docker deployment, with no exception for loopback or for the agent endpoint.
- The application is reachable only through the proxy.
- A stable, memorable default address, `https://logbook.home.arpa:8443`, that drops the port number when the owner sets the TLS port to 443 on a host where it is free.
- Keep the application's code change as small as the requirement allows.

**Non-Goals:**
- TLS inside the application, or changing how certificates are made. Caddy keeps that job.
- Making development runs (`npm start`, the demo, the dev server) use TLS.
- A real-domain certificate mode, Tailscale, container hardening beyond network isolation, off-host backups, a trust onboarding page. Separate changes.

## Decisions

**D1. The proxy terminates TLS; plain HTTP exists only on a private Docker network.** Caddy already makes and renews certificates from its own certificate authority and is a mature TLS stack, and Node cannot create certificates without a new dependency. The plaintext hop never leaves the host's kernel; anyone able to observe it already controls the host and its data volume. *Alternatives:* TLS inside the application (needs a certificate library and a certificate authority key to protect inside the application, and still needs trust steps); Tailscale (needs an account; kept as a later option).

**D2. Two networks.** The logbook joins an internal network (`internal: true`, so it also has no outbound access) shared only with Caddy. Caddy joins that network and a second one that carries the published port. *Alternative:* the default network with no published port: simpler, but any other container on that network can still reach the plaintext port. The logbook is not expected to make outbound connections; this was confirmed: with no route out it starts, serves, backs up and passes its integrity check. A useful side effect found in testing: Docker does not publish the ports of a container attached only to an internal network, so even a `ports:` entry added to the logbook by mistake exposes nothing; a port added to Caddy is the only way to leak one, and the stack check catches that.

**D3. No plain port is published; tooling goes through the proxy.** Health checks in CI and release use the TLS address (trusting the exported root, which also proves the trust path) or run inside the container with `docker compose exec`. The image's own health check stays plain, on the container's own loopback, which nothing outside can reach. The command-line tools already run inside the container.

**D4. One setting names the deployment.** The existing hosts setting (`LOGBOOK_HOSTS`) defaults to `logbook.home.arpa` and feeds both Caddy's site names (so the certificate covers them) and the application's host allow-list, so they cannot drift. `localhost` stays valid. *Alternative:* a separate setting per consumer, which invites mismatches such as a certificate without a matching allow-list entry. A catch-all site in Caddy's configuration refuses any request whose `Host` does not match a listed name with `421`, and an unknown name in the TLS handshake fails there; Caddy's `strict_sni_host` setting was tried and rejected because it also refuses the listed IP-address names, which have no handshake name. `.home.arpa` is the name reserved for home networks, which nothing can claim publicly; `logbook.app` was rejected because it is a registered public domain, and `*.localhost` because the owner's operating system does not resolve it, so agent hosts would fail.

**D5. The password requirement follows exposure, not the name.** With a default name, the allow-list is never empty, so the existing startup refusal ("extra hosts need a sign-in password") would fail every first run. The refusal exists to stop opening the logbook to a network without a sign-in; whether the logbook is open to a network is decided by the address the compose file publishes the TLS port on (`LOGBOOK_BIND`, loopback by default). The compose files pass that address to the application, and the refusal applies only when it is not a loopback address. *Alternatives:* leave the refusal and make the default name need a password (a worse first run, and contradicts the accepted first-run cost, which is only the certificate warning); set the "insecure network" override by default (misleading and it disables the check where it matters). This is the one required application change.

**D6. The default TLS port is 8443.** A port-free address needs the host port to be 443. The spike on the owner's runtime (Rancher Desktop on macOS) found that privileged ports can be published without extra rights (a test on 444 worked), but 443 is already held by the runtime's own forwarder to the Kubernetes ingress (Traefik). Publishing 443 then looks successful (the container is Up and Docker lists the mapping) while requests to the host's 443 are answered by the other service with a `404`. Freeing it would mean disabling Kubernetes, which is not a reasonable requirement for this application, so the default is 8443 and the address carries the port. The port stays configurable: setting 443 on a host where it is free gives the port-free address, and the documentation says what a 404 from another server on that port means. *Alternative:* 443 by default, which would fail confusingly on the owner's own machine.

**D7. Development runs are unchanged and labelled.** `npm start`, the demo and the dev server stay plain HTTP bound to the loopback address and keep the loopback-only host guard, and the documentation says they are for development. Real use is the Docker deployment. *Alternatives:* refuse to start without TLS files, or add TLS to the application: both add friction or code for a mode that is not a deployment.

**D8. Trust is documented, not hidden.** The existing steps for exporting Caddy's root and trusting it per operating system stay, with a way to check the root's fingerprint, plus guidance for agent hosts (trust the root in the operating system, or point the host's certificate setting, such as `NODE_EXTRA_CA_CERTS`, at the exported file), and how to give the name to the host computer and to other devices (hosts entry, or the router's DNS).

**D9. The two compose files change identically.** The CI check that they differ only in the image source stays, so the new networks, ports and default name are made in both.

## Risks / Trade-offs

- **Agent hosts may not trust the local authority** → documented steps per host kind, tested against the host the owner actually uses; the smoke script takes the root file so the trust path is exercised.
- **Whoever trusts Caddy's root trusts anything it signs** → documented: install it only on devices the owner controls, keep the Caddy data volume private.
- **Port 443 can be silently owned by something else** → the default is 8443 (D6), and the documentation covers recognising and resolving a clash.
- **The internal network blocks something the logbook needs** → verify in the stack test that it starts, serves, backs up and passes its integrity check with no outbound access.
- **Existing agent configurations stop working** → accepted (0.x, no users); the release notes and the agent guide give the new address.
- **A hosts entry covers only one computer** → documented routes for other devices; not solved here.
- **Resolvers may treat `.home.arpa` oddly (router DNS-rebind protection)** → the host computer uses its hosts file, which does not depend on a resolver; other devices are documented as best effort.

## Migration Plan

One release. Update both compose files, the documentation and the checks together; the version bump follows the release process. Existing users (none expected) move any agent configuration from `http://127.0.0.1:3000/mcp` to the TLS address and add the hosts entry. Rollback is reverting the compose files; data volumes are unaffected.

## Open Questions

- Whether to ship a small host-side helper for the hosts entry and for trusting the root, or keep both as documented commands. Documentation first; a helper can follow without changing the requirements.
- A trust onboarding page, and a real-domain mode with a publicly trusted certificate, are for later changes.
