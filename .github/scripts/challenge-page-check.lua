-- Checks how npmpro_pages.lua puts CrowdSec's bot detection check into the chosen page (Settings, Landing pages), with
-- the real module and a small stand-in for nginx. Without a third argument CrowdSec's page is a short copy of the one
-- of CrowdSec 1.8.3; crowdsec-parser-check.sh passes the page a real CrowdSec sent.
-- Usage: luajit challenge-page-check.lua <npmpro_pages.lua> <NPMpro's challenge.html> [CrowdSec's page]
local MODULE, BUILTIN, REAL = arg[1], arg[2], arg[3]
local PAGE = "/data/public/pages/global/challenge.html"
local ADMIN_PAGE = "/usr/local/nginx/html/npmpro/challenge.html"
local SLOT = "{{.CrowdsecChallenge}}"

local function read(name)
  local file = assert(io.open(name, "rb"))
  local text = file:read("*a")
  file:close()
  return text
end

-- read before io.open is replaced: the smoke test passes the file the backend wrote, which has the path of PAGE
local builtin = read(BUILTIN)

local BLOCK = [[<!-- Attribution. Part of the challenge block so it is present on every page. -->
<style>#crowdsec-attribution{position:fixed}</style>
<div id="crowdsec-attribution">CrowdSec</div>
<script>window.__crowdsecChallengeStatus = "pending";</script>
<script>var _powD=20,_powP="b6%1fe",_ts="1"</script>
<script src="/crowdsec-internal/challenge/fpscanner.js"></script>
<script type="module">
run("100%", "%0")
</script>]]
local SAMPLE = '<!DOCTYPE html>\n<html lang="en"><body>\n<div id="coin"></div>\n'
  .. BLOCK .. "\n<script>const status = window.__crowdsecChallengeStatus</script>\n</body></html>"

local logs, sent, page_file
local io_open = io.open
io.open = function(name, mode)
  if name == ADMIN_PAGE then
    return { read = function() return builtin end, close = function() end }
  end
  if name ~= PAGE then
    return io_open(name, mode)
  end
  if page_file == nil then
    return nil
  end
  return { read = function() return page_file end, close = function() end }
end

-- the module as after an nginx reload, with this page chosen (nil: no file)
local function load(chosen)
  logs, page_file = {}, chosen
  ngx = {
    INFO = "info", WARN = "warn", ERR = "err",
    log = function(level, ...)
      if level ~= "info" then
        logs[#logs + 1] = level .. ": " .. table.concat({ ... })
      end
    end,
    time = function() return 0 end,
    now = function() return 0 end,
    var = { remote_addr = "203.0.113.7", host = "a<b", npmpro_host_id = "1", request_id = "r" },
  }
  local challenge = {
    apply = function(status, body, headers, cookies)
      sent = { status = status, body = body, headers = headers, cookies = cookies }
    end,
  }
  ngx.exec = function() end
  local pages = dofile(MODULE)
  pages.wrap({ apply = function() end }, { apply = function() end }, challenge)
  return challenge, pages
end

local failed = 0
local function check(name, ok)
  io.write(ok and "ok   " or "FAIL ", name, "\n")
  if not ok then
    failed = failed + 1
  end
end

local body = REAL and read(REAL) or SAMPLE
local from = string.find(body, "<!-- Attribution. Part of the challenge block", 1, true)
local module_at = string.find(body, '<script type="module">', from or 1, true)
local _, to = string.find(body, "</script>", module_at or 1, true)
local block = from and to and string.sub(body, from, to) or "(no block)"
if not REAL then
  assert(block == BLOCK)
end

local CUSTOM = '<html><p><!--# echo var="remote_addr" --> <!--# echo var="host" --></p>{{.Meta}}' .. SLOT .. "<i>end</i></html>"
local challenge, pages = load(CUSTOM)
check("CrowdSec's page holds the block the module looks for", pages.challenge_block(body) == block)
challenge.apply(200, body, { ["Content-Length"] = { "9" }, ["Content-Type"] = { "text/html" } }, { "c=1" })
check("the custom page holds the block unchanged, its values filled and escaped",
  sent.body == "<html><p>203.0.113.7 a&lt;b</p>" .. block .. "<i>end</i></html>")
check("the status, the cookies and the other headers pass, the length is dropped",
  sent.status == 200 and sent.cookies[1] == "c=1" and sent.headers["Content-Type"][1] == "text/html"
    and sent.headers["Content-Length"] == nil)
check("nothing is logged", #logs == 0)

for name, other in pairs({
  ["a script of the check"] = "var a=1;_powP=2;",
  ["an empty answer"] = "",
  ["the result of the check"] = '{"status":"ok"}',
}) do
  local headers = { ["Content-Length"] = { "9" } }
  challenge.apply(200, other, headers, nil)
  check(name .. " passes unchanged", sent.body == other and sent.headers == headers and #logs == 0)
end
challenge.apply(302, nil, nil, nil)
check("an answer without a body passes", sent.status == 302 and sent.body == nil)

-- a page of an older or a changed CrowdSec is shown as it is, never without its check
for name, pattern in pairs({
  ["without the start of the block"] = "<!%-%- Attribution%. Part of the challenge block",
  ["without the module script"] = '<script type="module">',
  ["without the scripts of the check"] = "/crowdsec%-internal/challenge/",
}) do
  local changed = string.gsub(body, pattern, "<!-- ")
  challenge = load(CUSTOM)
  challenge.apply(200, changed, nil, nil)
  challenge.apply(200, changed, nil, nil)
  check("a page " .. name .. " is shown unchanged, with one warning", sent.body == changed and #logs == 1)
end
local doubled = string.gsub(body, "</body>", function() return '<script>var _powP="x"</script></body>' end)
challenge = load(CUSTOM)
challenge.apply(200, doubled, nil, nil)
check("a page with a part of the check outside the block is shown unchanged", sent.body == doubled and #logs == 1)

for name, chosen in pairs({ ["no file"] = false, ["an empty file (CrowdSec's own page)"] = "" }) do
  challenge = load(chosen or nil)
  challenge.apply(200, body, nil, nil)
  check(name .. ": CrowdSec's page, no log line", sent.body == body and #logs == 0)
end
for name, chosen in pairs({ ["without the slot"] = "<html></html>", ["with two slots"] = SLOT .. SLOT }) do
  challenge = load(chosen)
  challenge.apply(200, body, nil, nil)
  check("a page " .. name .. ": CrowdSec's page, one error", sent.body == body and #logs == 1)
end

challenge = load('<!--# config timefmt="%Y" -->' .. SLOT .. '<!--# echo var="date_gmt" -->')
challenge.apply(200, body, nil, nil)
check("a time format set above the slot holds below it", sent.body == block .. "1970")

-- the admin UI (npmpro_host_id npmpro): the answer goes through ngx.exec and serve
local function on_admin_ui(chosen)
  local admin, module = load(chosen)
  ngx.var.npmpro_host_id = "npmpro"
  admin.apply(200, body, nil, nil)
  module.serve("challenge")
  return sent.body
end
local custom_there = on_admin_ui("<script>custom()</script>" .. SLOT)
check("the admin UI shows NPMpro's page in place of a custom one, with the block",
  not string.find(custom_there, "custom()", 1, true) and string.find(custom_there, block, 1, true) ~= nil
    and string.find(custom_there, "npmpro-texts", 1, true) ~= nil)
check("the admin UI shows CrowdSec's own page when that is chosen", on_admin_ui("") == body)

challenge = load(builtin)
challenge.apply(200, body, nil, nil)
local at = string.find(sent.body, block, 1, true)
check("NPMpro's page holds the block and no template action",
  sent.body ~= body and at ~= nil and not string.find(string.sub(sent.body, 1, at - 1), "{{", 1, true) and #logs == 0)

if failed > 0 then
  io.write(failed, " failed\n")
  os.exit(1)
end
