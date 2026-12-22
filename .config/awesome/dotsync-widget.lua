-- Dotfiles sync indicator for the wibar.
--
-- Shows `dotsync status --short` (e.g. "dots ●2 ↓1"), and nothing when the
-- repository is clean and in sync. It only reads local git state; fetching
-- and notifications are done by the dotsync.timer systemd user unit.
--
--   left click    open the dotsync TUI in the repository (report fallback)
--   middle click terminal running `dotsync commit --push` (asks first)
--   right click  fetch now (`dotsync check`) and refresh
--
-- Usage in rc.lua: local dotsync_widget = require("dotsync-widget")()

local awful = require("awful")

local DOTSYNC = os.getenv("HOME") .. "/.local/scripts/dotsync"
local DEFAULT_REFRESH_S = 60

return function(args)
	args = args or {}
	local terminal = args.terminal or os.getenv("TERMINAL") or "xterm"

	local widget, timer = awful.widget.watch(
		DOTSYNC .. " status --short",
		args.refresh_s or DEFAULT_REFRESH_S,
		function(w, stdout)
			local s = stdout:gsub("%s+$", "")
			w:set_text(s == "" and "" or (" dots " .. s .. " "))
		end
	)

	local function refresh()
		timer:emit_signal("timeout")
	end

	widget:buttons(awful.util.table.join(
		awful.button({}, 1, function()
			awful.spawn({
				terminal, "-e", "sh", "-c",
				'cd "$(' .. DOTSYNC .. ' root)" && ' .. DOTSYNC
					.. ' tui || { ' .. DOTSYNC
					.. '; printf "\\nEnter to close"; read _; }',
			})
		end),
		awful.button({}, 2, function()
			awful.spawn({
				terminal, "-e", "sh", "-c",
				DOTSYNC .. ' commit --push; printf "Enter to close"; read _',
			})
		end),
		awful.button({}, 3, function()
			awful.spawn.easy_async(DOTSYNC .. " check", refresh)
		end)
	))

	return widget
end
