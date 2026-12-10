# deployment-transport Specification

## Purpose

Defines how the deployed logbook can be reached: which ports it opens, that only encrypted connections are offered from outside its container network, how it is named, and how devices come to trust it.

## Requirements

### Requirement: Only the TLS port is published
The Docker deployment SHALL publish no port to the host other than the TLS port.

#### Scenario: Default start
- **WHEN** the deployment is started with its default settings
- **THEN** the TLS port accepts connections on the host
- **AND** a connection to the logbook's former plain-HTTP port on the host is refused

#### Scenario: No plain listener on any address
- **WHEN** the host's listening ports are inspected after the deployment starts
- **THEN** none belongs to the logbook except the TLS port

### Requirement: The TLS port is private to the host by default
The deployment SHALL publish the TLS port on the host's loopback address unless the owner chooses a wider address.

#### Scenario: Default address
- **WHEN** the deployment is started without choosing an address
- **THEN** the TLS port is reachable from the host computer
- **AND** it is not reachable from other devices on the network

#### Scenario: Owner opens it to the network
- **WHEN** the owner chooses to publish the TLS port on all addresses
- **THEN** other devices on the network can reach the TLS port

### Requirement: The application is reachable only through the proxy
The application SHALL run on a private network shared only with the TLS proxy, with no other container able to reach it and no outbound connections from it.

#### Scenario: Another container
- **WHEN** a container that is not part of the deployment tries to connect to the application
- **THEN** the connection cannot be made

#### Scenario: Normal operation without outbound access
- **WHEN** the deployment runs with the application's outbound access unavailable
- **THEN** it starts, serves the screens, makes a verified backup and passes its integrity check

### Requirement: All interfaces are served over TLS
The web screens, the API and the agent endpoint SHALL be served through the TLS port.

#### Scenario: Web screens
- **WHEN** the owner opens the deployment's address in a browser that trusts its certificate
- **THEN** the logbook loads over TLS without a warning

#### Scenario: Agent endpoint over TLS with a token
- **WHEN** an agent connects to the agent endpoint over TLS with a valid token
- **THEN** the call is accepted

#### Scenario: Agent endpoint without a token
- **WHEN** a call arrives at the agent endpoint over TLS without a valid token
- **THEN** it is refused

### Requirement: Agent clients verify the certificate
The deployment SHALL work with agent clients that verify the server's certificate, without turning verification off.

#### Scenario: Client trusting the exported root
- **WHEN** an agent client is configured to trust the deployment's exported root certificate and connects to the agent endpoint
- **THEN** the connection succeeds with verification on

#### Scenario: Client that does not trust it
- **WHEN** an agent client that does not trust the root connects
- **THEN** the connection fails because the certificate is not trusted

### Requirement: Plain requests under a deployment name are refused
The application SHALL refuse a plain-HTTP request addressed to any name other than the host computer's own loopback names.

#### Scenario: Plain request under the deployment name
- **WHEN** a request that did not arrive over TLS is addressed to the deployment's name
- **THEN** it is refused with a message saying HTTPS is required

### Requirement: Default name
The deployment SHALL answer to `logbook.home.arpa` by default, with a certificate that covers that name, in addition to `localhost`.

#### Scenario: The default name
- **WHEN** a device that resolves `logbook.home.arpa` to the host connects to it over TLS and trusts the root
- **THEN** the logbook is served and the certificate matches the name

#### Scenario: An unknown name
- **WHEN** a request is addressed to a name that is neither configured nor `localhost`
- **THEN** it is refused

### Requirement: One setting names the deployment
The names the certificate covers and the names the application accepts SHALL come from the same setting.

#### Scenario: Adding a name
- **WHEN** the owner adds another name to that setting and restarts the deployment
- **THEN** the certificate covers it and the application accepts requests addressed to it

### Requirement: Sign-in follows exposure
The deployment SHALL start without a sign-in password when the TLS port is published on loopback only, and SHALL refuse to start without one when it is published on a wider address, unless the owner explicitly overrides that.

#### Scenario: Default first run
- **WHEN** the deployment starts with default settings and no password
- **THEN** it starts normally

#### Scenario: Opened to the network without a password
- **WHEN** the owner publishes the TLS port on all addresses without a password
- **THEN** the application refuses to start and says a password is required

#### Scenario: Opened to the network with a password
- **WHEN** the owner publishes the TLS port on all addresses and sets a password of at least 12 characters
- **THEN** it starts and asks for the password

### Requirement: Default TLS port
The TLS port SHALL default to 8443 and SHALL be configurable, including to 443.

#### Scenario: Default address
- **WHEN** the owner uses the default settings
- **THEN** the logbook is served at `https://logbook.home.arpa:8443`

#### Scenario: Standard port
- **WHEN** the owner sets the TLS port to 443 on a host where that port is free
- **THEN** `https://logbook.home.arpa` works without a port number

#### Scenario: Custom port
- **WHEN** the owner sets a different TLS port
- **THEN** the logbook is served on that port and not on 8443

### Requirement: Trust steps are documented
The deployment guide SHALL explain how to make a device trust the deployment's certificate authority, how to verify the root's fingerprint, how an agent host is made to trust it, and how a device obtains the deployment's name.

#### Scenario: A new device
- **WHEN** the owner follows the guide on a new browser device
- **THEN** the device trusts the certificate and loads the logbook without a warning

#### Scenario: Another device obtaining the name
- **WHEN** the owner follows the guide to give another device the name
- **THEN** that device reaches the logbook by name

### Requirement: Development runs are local and labelled
Running the application directly, outside the Docker deployment, SHALL listen on the loopback address only, and the documentation SHALL say that mode is for development.

#### Scenario: Direct run
- **WHEN** the application is started directly with default settings
- **THEN** it listens on the loopback address only

#### Scenario: Documentation
- **WHEN** a reader looks up how to run the application directly
- **THEN** the documentation states it is plain HTTP for development and points to the Docker deployment for real use
