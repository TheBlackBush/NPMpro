## What is a Stream?

A relatively new feature for Nginx, a Stream will serve to forward TCP/UDP
traffic directly to another computer on the network.

If you're running game servers, FTP or SSH servers this can come in handy.

**Tags** (up to 10) label the host; click one in the list to filter by it.

### Load balancing

**Add server** below the forward row sends a stream to more than one server. The **Method** select appears from two servers:

- **Round robin**: the servers take turns (default).
- **Least connections**: the next connection goes to the server with the fewest open connections. Good for long-lived connections.
- **Hash**: the same client address always reaches the same server.
- **Random (two choices)**: picks two servers at random and uses the one with fewer connections.

Each server has the options **Weight** (a bigger weight gets more connections), **Max fails** and **Fail timeout**, **Backup** (gets connections only when the other servers are unavailable) and **Down** (gets no connections). Backup is refused with hash and random. Every server needs a port, the forward port included (a `unix:` socket takes none).

Servers are taken out after failed requests (max fails within the fail timeout) and come back after the fail timeout. NPMpro sends no health checks.

TCP and UDP work alike; UDP balances per client session of datagrams. TLS to the upstream and the proxy protocol apply to every server alike. Extra servers are not possible for a stream on `$server_port`, or when the forward host is a `cu_` name or holds a variable (`$`); switching the forward port to `$server_port` removes them with a notice. A custom `cu_` upstream stays possible for advanced setups (see Load balancing in the wiki).

### Connection limit

On the Advanced tab, the **Connection limit** card starts closed with a summary (**Off**, or **On** with the connections and **dry run**); the switch in its title turns the limit on and opens it, to cap how many connections one client IP can hold open to the stream at once. Connections over **Max connections per client IP** are closed. TCP connections and UDP sessions are counted apart. A stream sees the address of the client that connects to it, never `X-Forwarded-For`: behind a TCP proxy or load balancer all clients share one address and one limit. **Count and log only** logs what would be refused and blocks no one. No CrowdSec scenario reads these lines. More in the wiki: Rate limiting (Streams).
