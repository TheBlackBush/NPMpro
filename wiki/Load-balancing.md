# Load balancing

NPMpro can spread the requests of a proxy host or a custom location, and the connections of a stream, over several upstream servers. A good starting setup is two servers with the default method (round robin) and the default options. Add servers on the Details tab of the host or location, or in the stream window; the API takes the same settings (see [Through the API](#through-the-api)).

## In the form

Under the forward row of a proxy host (Details tab) or of a custom location, **Add server** adds another server. Each server row has a host, a port, an options button and a remove button.

- The **Method** select appears as soon as there are two or more servers. Removing the last extra server sets the method back to round robin.
- Each server's options button opens **Server options**: **Weight**, **Max fails**, **Fail timeout** (seconds), **Backup** and **Down**. Options that differ from the defaults show as small badges on the row, such as "weight 3" or "backup".
- With the **Hash** method, a **Hash key** select appears: **Client address**, **Request URI** or **Host name**.
- The host list shows "+N" next to the destination when a host has more servers, and its search finds any of them.

Add server is hidden when the host or location cannot take extra servers (see [What cannot take several servers](#what-cannot-take-several-servers)).

## Methods

| Method | Proxy host | Stream | Good for |
|---|---|---|---|
| **Round robin** (default) | yes | yes | The servers take turns |
| **Least connections** | yes | yes | Long requests and websockets: the next request goes to the server with the fewest open connections |
| **IP hash** | yes | no | Apps that keep their sessions on one server: a client address always reaches the same server |
| **Hash** | yes, with a key | yes, client address only | The same, with a key you choose (client address, request URI or host name) |
| **Random (two choices)** | yes | yes | Picks two servers at random and uses the one with fewer open connections |

## Weight, backup and down

- **Weight**: a bigger weight gets more requests (1 to 100, default 1).
- **Max fails** and **Fail timeout**: a server is taken out after max fails failed requests within the fail timeout, and comes back after the fail timeout. NPMpro sends no health checks, so requests that fail find a server that is down.
- **Backup**: the server gets requests only when the other servers are unavailable. Backup is refused with IP hash, Hash and Random (two choices).
- **Down**: the server gets no requests. Use it to take a server out for maintenance without removing it from the list.

The list needs at least one server that is neither backup nor down.

## Requests and retries

- Every server uses the host's scheme and path, so `https://` servers are all reached over HTTPS and a custom location's path goes to each server.
- A request that cannot connect to a server, or times out, goes to the next server. A POST, PATCH or LOCK request that already reached a server is not sent again, also after a timeout: it gets the error. An error answer (a 5xx) from a server is passed on to the visitor as it is.
- The SNI is the visitor's host name, for HTTPS upstreams.
- **Disable Request Buffering** (see [Host options](Host-options)) sends the request body as it arrives. A body that has started to go to one server cannot be sent again to another, so a failed request is not retried on a second server. Keep buffering on unless you stream or upload big files.

NPMpro does not verify the certificates of HTTPS upstreams, so a self-signed certificate works (see [Upstream certificates](Security-Network-and-TLS#upstream-certificates)).

## What cannot take several servers

A proxy host or a custom location takes no extra servers when:

- its scheme is `path` (files or PHP) or `empty`;
- its forward host is a `cu_` name (use your own upstream block instead, see [Your own upstream block](#your-own-upstream-block));
- its forward host holds a variable (`$`), because nginx does not expand variables in a server group.

Such a host keeps its one server with default options and round robin. Switching the scheme to `path` or `empty` clears the extra servers and resets the method and the options. A `cu_` name or a `$` typed into the forward host clears nothing: the form shows what to remove, and **Set back to defaults** in the options button resets a first-server option.

## What is not offered

- Sticky sessions (cookies that pin a visitor to a server): use IP hash or the Hash method instead.
- Least time, and a maximum number of connections per server.
- Retries on 5xx answers, and active health checks.

## Streams

A stream works like a proxy host, with these differences:

- **Add server** is in the stream window (Details).
- There are four methods: IP hash is not offered. Hash always uses the client address.
- Backup is refused with Hash and Random (two choices), as for proxy hosts.
- Every server needs a port, because nginx has no default port for stream servers (a proxy host server without a port uses port 80). A `unix:` socket takes no port.
- A stream takes no extra servers when it forwards to `$server_port`, or when its forward host is a `cu_` name or holds a variable (`$`). Switching the forward port to `$server_port` removes the extra servers, resets the method and the first server's options, and shows a notice.
- TCP and UDP work alike; the datagrams of one UDP client go to the same server while its session lasts. TLS to the upstream and the proxy protocol apply to every server alike.

## Through the API

A proxy host, each of its custom locations and a stream can forward to several servers. The first server stays in `forward_scheme`, `forward_host` and `forward_port` (for a custom location, its target). Send the extra servers in `npmpro_servers`, the method in `npmpro_lb_method` and the first server's options in the `npmpro_lb_*` fields. The field names, ranges and defaults are in the [API reference](API-tokens-and-MCP#api-reference), which the web UI serves at `/api-reference`.

A request that leaves out `npmpro_servers` or an `npmpro_lb_*` field keeps the stored value. Send an empty `npmpro_servers` list to remove the extra servers. A stream needs no hash key in the request: NPMpro sets it.

A `PUT` to a proxy host changes only the fields it sends. This example adds two extra servers and sets least connections:

```json
{
  "forward_scheme": "http",
  "forward_host": "app1.lan",
  "forward_port": 8080,
  "npmpro_lb_method": "least_conn",
  "npmpro_servers": [
    { "host": "app2.lan", "port": 8080, "weight": 1, "max_fails": 1, "fail_timeout": 10, "backup": false, "down": false },
    { "host": "app3.lan", "port": 8080, "weight": 3, "max_fails": 1, "fail_timeout": 10, "backup": false, "down": false }
  ]
}
```

These saves are refused with an error:

| Request | Why |
|---|---|
| `backup` on a server with `ip_hash`, `hash` or `random_two` | These methods do not support backup |
| No server that is neither `backup` nor `down` | Nothing could answer |
| Two servers with the same host and port | Duplicate |
| More than 32 servers, the first one included | Limit |
| Extra servers, another method or other first-server options on a host or location with scheme `path` or empty, a `cu_` forward host or a `$` variable in it | It cannot take servers |
| A stream server without a port (a `unix:` socket excepted), or an empty `forwarding_port` on a stream with extra servers, another method or other first-server options | A stream needs a port per server |

A client that changes the scheme of a host with extra servers to path or empty, or its forward host to a `cu_` name or a `$` variable, must clear `npmpro_servers` and reset the method and options in the same request, otherwise the save is refused (400).

## Your own upstream block

For setups the form does not cover, write the upstream block yourself.

1. Edit `http_top.conf` (or `stream_top.conf` for streams) in `custom_nginx` of your data folder (`/opt/npmpro/custom_nginx` with the compose file).
2. Add an `upstream` block with your servers (see the nginx documentation for [http](https://nginx.org/en/docs/http/ngx_http_upstream_module.html) and [stream](https://nginx.org/en/docs/stream/ngx_stream_upstream_module.html)). All servers must run the same protocol: http(s) or grpc(s) for proxy hosts, tcp, udp or proxy protocol for streams. For example:

   ```
   upstream cu_mybackend {
     zone cu_mybackend 128k;
     server 127.0.0.1:44 resolve;
     server 127.0.0.1:33 resolve;
     server 127.0.0.1:22 resolve;
     server 192.168.1.11:44 backup resolve;
   }
   ```

3. Set up the proxy host or stream in the UI as usual, but enter the exact name of your upstream block (for example `cu_mybackend`) as the forward host and leave the forward port empty (the ports are in the upstream block).

The `cu_` prefix (short for custom upstream) is required: NPMpro uses it to see that the name refers to your block and does not generate its own.

Forward authentication upstreams (in settings, variables or host fields) can use such a block too: give the scheme and the block's name without a port (for example `http://cu_myauth`). SNI and the Host header are then set to the requested host, so the servers in the block must point to the auth service itself and not to NPMpro.
