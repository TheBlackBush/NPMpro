# Load balancing

NPMpro can spread the requests of a proxy host or stream over several upstream servers.

## Through the API

A proxy host and each of its custom locations can forward to several servers, with a balancing method and options per server. Send the extra servers in `npmpro_servers` and the method and the first server's options in the `npmpro_lb_*` fields. The admin UI does not show these fields yet; they follow in a later version.

The first server stays in `forward_scheme`, `forward_host` and `forward_port` (for a custom location, its target). The extra servers are the list `npmpro_servers`, in order. Each server has these fields:

- `host`: a host name, an IPv4 address, an IPv6 address in brackets (`[fd00::1]`) or `unix:/path` (with port 0). No scheme, no path, no `cu_` name and no `$` variable: nginx does not expand variables in a server group. `unix:` servers are for administrators only, as for the first server.
- `port`: the port, 1 to 65535, or 0 for none (always 0 for a `unix:` server).
- `weight`: 1 to 100, default 1.
- `max_fails`: 0 to 100, default 1. 0 turns the failure accounting off.
- `fail_timeout`: 1 to 3600 seconds, default 10.
- `backup`: the server is used only when the other servers cannot answer.
- `down`: the server gets no requests.

The first server's own options are `npmpro_lb_weight`, `npmpro_lb_max_fails`, `npmpro_lb_fail_timeout`, `npmpro_lb_backup` and `npmpro_lb_down`.

The method is `npmpro_lb_method`, one of:

- `round_robin` (default): the servers take turns.
- `least_conn`: the server with the fewest open connections gets the request.
- `ip_hash`: a client always reaches the same server.
- `hash`: the server is chosen from a key, set in `npmpro_lb_hash_key` to `$remote_addr`, `$request_uri` or `$http_host`. The key is needed for `hash` and ignored for the other methods.
- `random_two`: two servers are picked at random and the one with fewer open connections gets the request.

Servers are taken out after failed requests (max fails within the fail timeout) and come back after the fail timeout.

A request that leaves out `npmpro_servers` or an `npmpro_lb_*` field keeps the stored value. Send an empty `npmpro_servers` list to remove the extra servers.

These save requests are refused with an error:

- `backup` on a server with `ip_hash`, `hash` or `random_two`.
- No server that is neither `backup` nor `down`.
- Two servers with the same host and port.
- More than 32 servers in all, the first one included.
- Extra servers, a method other than `round_robin` or a first-server option other than its default on a host or location whose scheme is `path` or empty, whose forward host is a `cu_` name, or whose forward host holds a `$` variable.

An API client that changes the scheme of a host or location that has extra servers to path or empty, or its forward host to a `cu_` name or a `$` variable, must also clear `npmpro_servers` and reset the method and options in the same request; otherwise the save is refused (400).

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

## Custom upstream blocks

1. Open and edit this file: `/opt/npmpro/custom_nginx/http_top.conf` (or `/opt/npmpro/custom_nginx/stream_top.conf` for streams), if you changed /opt/npmpro to a different path make sure to change the path to fit
2. Set the upstream directive(s) with your servers which should be load balanced (https://nginx.org/en/docs/http/ngx_http_upstream_module.html / https://nginx.org/en/docs/stream/ngx_stream_upstream_module.html), they need to run the same protocol (either http(s) or grpc(s) for proxy hosts or tcp/udp/proxy protocol for streams), like this for example:
```
upstream cu_mybackend {
  zone cu_mybackend 128k;
  server 127.0.0.1:44 resolve;
  server 127.0.0.1:33 resolve;
  server 127.0.0.1:22 resolve;
  server 192.168.1.11:44 backup resolve;
}
```
3. Configure your proxy host/stream like always in the UI, but set the hostname to the exact name of your upstream block (e.g. `cu_mybackend`) and leave the forward port field empty (ports are defined inside the upstream block)
   - The `cu_` prefix (short for **c**ustom **u**pstream) is required: NPMpro uses it to detect that the hostname refers to a custom upstream block and skips generating its own upstream block for it
   - This also works for forward authentication upstreams (settings, variables or host fields), use the scheme and the name of your upstream block without port (e.g. `http://cu_myauth`), SNI and Host header are then set to the requested host like for proxy hosts, so the servers inside the upstream block need to point directly to the auth service and not to NPMpro itself
