-- Fills the server-side include (SSI) commands of the CrowdSec ban and captcha pages for each answer, with the rules of
-- backend/lib/landing-pages/placeholders.js: echo of remote_addr, host, status, date_gmt, date_local and
-- npmpro_visit_time (HTML-escaped) and config timefmt; other commands are dropped. nginx's own SSI cannot run on these
-- pages: the bouncer answers from the access phase of the visitor's location, where ssi would also parse the upstream's
-- pages.
local M = {}

local DEFAULT_TIMEFMT = "%A, %d-%b-%Y %H:%M:%S %Z"
local ESCAPES = { ["&"] = "&amp;", ["<"] = "&lt;", [">"] = "&gt;", ['"'] = "&quot;", ["'"] = "&#39;" }

local function escape(text)
  return (string.gsub(text, "[&<>\"']", ESCAPES))
end

-- the filled text and the time format at its end, for a page filled in two parts
function M.fill(html, status, timefmt)
  timefmt = timefmt or DEFAULT_TIMEFMT
  local now = ngx.time()
  local text = string.gsub(html, "<!%-%-#%s*(%l+)(.-)%-%->", function(command, attributes)
    local values = {}
    for name, value in string.gmatch(attributes, '(%l+)="([^"]*)"') do
      values[name] = value
    end
    if command == "config" then
      if values.timefmt then
        timefmt = values.timefmt
      end
      return ""
    end
    if command ~= "echo" then
      return ""
    end
    local value
    if values.var == "remote_addr" then
      value = ngx.var.remote_addr
    elseif values.var == "host" then
      value = ngx.var.host
    elseif values.var == "status" then
      value = tostring(status)
    elseif values.var == "date_gmt" then
      value = os.date("!" .. timefmt, now)
    elseif values.var == "date_local" then
      value = os.date(timefmt, now)
    elseif values.var == "npmpro_visit_time" then
      value = ngx.var.npmpro_visit_time
    else
      return ""
    end
    if value == nil or value == "" then
      value = values.default or ""
    end
    return escape(value)
  end)
  return text, timefmt
end

-- The page filled, or nil with the error logged: the caller then falls back to the bouncer's own answer.
local function filled(html, status)
  if type(html) ~= "string" then
    ngx.log(ngx.ERR, "[NPMpro pages] the page is not a string, using the bouncer's own answer")
    return nil
  end
  local ok, page = pcall(M.fill, html, status)
  if not ok then
    ngx.log(ngx.ERR, "[NPMpro pages] filling the page failed, using the bouncer's own answer: ", tostring(page))
    return nil
  end
  return page
end

-- On the admin UI (the admin server sets $npmpro_host_id to npmpro) every location sends a strict CSP that also reaches
-- the bouncer's answer and would block the page's styles and the captcha: the page is answered from an internal
-- location of conf.d/npmpro.conf instead, with the CSP of a landing page (and, for the captcha, of its provider). The
-- bot detection challenge goes the same way and keeps the CSP CrowdSec sends with it
local ADMIN_PAGES = { ban = "/.npmpro/crowdsec-ban", captcha = "/.npmpro/crowdsec-captcha", challenge = "/.npmpro/crowdsec-challenge" }
local modules = {}

-- The bot detection page (Settings, Landing pages). CrowdSec sends a whole page; the check itself is one block in it, the
-- same in every page (challenge_block.html.tmpl of CrowdSec). The block is taken out and put into the chosen page in
-- place of {{.CrowdsecChallenge}}. Without the file, or with an empty one (the choice "CrowdSec's own page"), CrowdSec's
-- page is shown
local CHALLENGE_PAGE = "/data/public/pages/global/challenge.html"
-- CrowdSec's policy for this page allows inline scripts, so a custom page could use the session of whoever opens the
-- admin UI: there the built-in page takes its place
local CHALLENGE_ADMIN_PAGE = "/usr/local/nginx/html/npmpro/challenge.html"
local CHALLENGE_SLOT = "{{.CrowdsecChallenge}}"
local BLOCK_START = "<!-- Attribution. Part of the challenge block"
local BLOCK_MODULE = '<script type="module">'
-- parts of the check: all of them in the block, none outside it, or the page is not one this code knows
local BLOCK_PARTS = { "__crowdsecChallengeStatus =", "_powP=", "/crowdsec-internal/challenge/", BLOCK_MODULE }

local function has(text, part)
  return string.find(text, part, 1, true) ~= nil
end

-- the page with exactly one slot, as the parts before and after it; nil when it cannot be used
function M.split_challenge_page(html)
  if type(html) ~= "string" then
    return nil
  end
  local from, to = string.find(html, CHALLENGE_SLOT, 1, true)
  if from == nil or string.find(html, CHALLENGE_SLOT, to + 1, true) ~= nil then
    return nil
  end
  -- another template action of a page written for CrowdSec ({{.Meta}}) has no value here
  local function clean(part)
    return (string.gsub(part, "{{%.%a+}}", ""))
  end
  return { before = clean(string.sub(html, 1, from - 1)), after = clean(string.sub(html, to + 1)) }
end

-- the block of the check in CrowdSec's page, or nil
function M.challenge_block(body)
  local from = string.find(body, BLOCK_START, 1, true)
  local module_at = from and string.find(body, BLOCK_MODULE, from, true)
  local _, to
  if module_at then
    _, to = string.find(body, "</script>", module_at, true)
  end
  if to == nil then
    return nil
  end
  local block, rest = string.sub(body, from, to), string.sub(body, 1, from - 1) .. string.sub(body, to + 1)
  for _, part in ipairs(BLOCK_PARTS) do
    if not has(block, part) or (part ~= BLOCK_PARTS[1] and has(rest, part)) then
      return nil
    end
  end
  return block
end

local function on_admin_ui()
  return ngx.var.npmpro_host_id == "npmpro"
end

local warned = false
local function challenge_apply(status_code, body, headers, cookies)
  local page = modules.challenge_page
  if page and on_admin_ui() then
    page = modules.challenge_admin_page
  end
  -- the scripts of the check, its result and its redirect come this way too and pass unchanged
  if page and type(body) == "string" and has(body, "_powP=") and has(body, "<html") then
    local ok, answer = pcall(function()
      local block = M.challenge_block(body)
      if block == nil then
        return nil
      end
      local before, timefmt = M.fill(page.before, status_code)
      return before .. block .. (M.fill(page.after, status_code, timefmt))
    end)
    if ok and answer then
      body = answer
      local kept = {}
      for name, values in pairs(headers or {}) do
        if string.lower(name) ~= "content-length" then
          kept[name] = values
        end
      end
      headers = kept
    elseif not warned then
      warned = true
      ngx.log(ngx.WARN, "[NPMpro pages] the bot detection check was not found in CrowdSec's page, which is shown as it is")
    end
  end
  return modules.challenge_original(status_code, body, headers, cookies)
end

local function read_challenge_page(name)
  local file = io.open(name, "rb")
  if file == nil then
    return nil
  end
  local html = file:read("*a")
  file:close()
  if html == "" then
    return nil
  end
  local page = M.split_challenge_page(html)
  if page == nil then
    ngx.log(ngx.ERR, "[NPMpro pages] the bot detection page needs {{.CrowdsecChallenge}} exactly once, CrowdSec's page is shown")
  end
  return page
end

-- the challenge answers on their way to the internal location, by request id: ngx.exec clears ngx.ctx. One that does
-- not arrive (nginx refused the request on the way) is dropped after CHALLENGE_SECONDS, when the next one is stored
local CHALLENGE_SECONDS = 10
local challenges = {}

local function keep_challenge(...)
  local now = ngx.now()
  for id, answer in pairs(challenges) do
    if answer.at < now - CHALLENGE_SECONDS then
      challenges[id] = nil
    end
  end
  challenges[ngx.var.request_id] = { at = now, args = { n = select("#", ...), ... } }
end

-- The page of the internal location: filled again here (the request is the same, so are the IP, host and time), with
-- the status the bouncer chose; the bare status when the page cannot be filled
function M.serve(kind)
  if kind == "challenge" then
    local id = ngx.var.request_id
    local answer = challenges[id]
    challenges[id] = nil
    if answer == nil then
      return ngx.exit(403)
    end
    return modules.challenge_apply(unpack(answer.args, 1, answer.args.n))
  end
  local status
  if kind == "ban" then
    status = tonumber(ngx.var.arg_status)
  else
    status = modules.captcha and modules.captcha.ret_code
  end
  if type(status) ~= "number" or status < 200 or status > 599 then
    status = 403
  end
  local source = kind == "ban" and modules.ban and modules.ban.template_str or modules.captcha and modules.captcha.Template
  local page = filled(source, status)
  if page == nil then
    return ngx.exit(status)
  end
  ngx.header.content_type = "text/html"
  ngx.status = status
  ngx.say(page)
  return ngx.exit(status)
end

-- The bouncer's own ban.apply and captcha.apply (lib/plugins/crowdsec/ban.lua and captcha.lua at LCSB_VER), with the
-- page filled. Compare them with the new upstream files when LCSB_VER changes (the Dockerfile checks their hashes).
-- When the fill fails, the original function answers with the unfilled page.
function M.wrap(ban, captcha, challenge)
  modules.ban, modules.captcha, modules.challenge_original = ban, captcha, challenge.apply
  modules.challenge_apply = challenge_apply
  modules.challenge_page = read_challenge_page(CHALLENGE_PAGE)
  modules.challenge_admin_page = modules.challenge_page and read_challenge_page(CHALLENGE_ADMIN_PAGE)
  local ban_apply, captcha_apply = ban.apply, captcha.apply
  ban.apply = function(ret_code)
    local status = ret_code or ban.ret_code
    if ban.redirect_location ~= "" or ban.template_str == "" then
      return ban_apply(ret_code)
    end
    if on_admin_ui() then
      return ngx.exec(ADMIN_PAGES.ban, { status = status })
    end
    local page = filled(ban.template_str, status)
    if page == nil then
      return ban_apply(ret_code)
    end
    ngx.header.content_type = "text/html"
    ngx.header.cache_control = "no-cache"
    ngx.status = status
    ngx.say(page)
    ngx.exit(status)
  end
  captcha.apply = function()
    if on_admin_ui() then
      return ngx.exec(ADMIN_PAGES.captcha)
    end
    local page = filled(captcha.Template, captcha.ret_code)
    if page == nil then
      return captcha_apply()
    end
    ngx.header.content_type = "text/html"
    ngx.header.cache_control = "no-cache"
    ngx.status = captcha.ret_code
    ngx.say(page)
    ngx.exit(captcha.ret_code)
  end
  challenge.apply = function(...)
    if on_admin_ui() then
      keep_challenge(...)
      return ngx.exec(ADMIN_PAGES.challenge)
    end
    return modules.challenge_apply(...)
  end
  ngx.log(ngx.INFO, "[NPMpro pages] the ban and captcha pages are filled")
end

return M
