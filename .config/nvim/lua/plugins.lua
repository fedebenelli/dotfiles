return {
	{
		"beauwilliams/focus.nvim",
		event = "VeryLazy",
		opts = {
			enable = true,
			commands = true,
		},
		init = function()
			-- Global variables like g:focusmode_width should ideally be set in `init`
			vim.g.focusmode_width = 90
		end,
		keys = {
			{ "<C-h>", "<cmd>FocusSplitLeft<CR>", desc = "Focus Split Left" },
			{ "<C-j>", "<cmd>FocusSplitDown<CR>", desc = "Focus Split Down" },
			{ "<C-k>", "<cmd>FocusSplitUp<CR>", desc = "Focus Split Up" },
			{ "<C-l>", "<cmd>FocusSplitRight<CR>", desc = "Focus Split Right" },
			{ "<leader>fm", "<cmd>FocusMaxOrEqual<CR>", desc = "Toggle Focus Max/Equal" },
		},
	},
	{ "folke/neodev.nvim" },
	{ "folke/which-key.nvim" },
	{ "pocco81/true-zen.nvim" },
	{
		"lervag/vimtex",
		lazy = false, -- we don't want to lazy load VimTeX
		-- tag = "v2.15", -- uncomment to pin to a specific release
		init = function()
			-- VimTeX configuration goes here, e.g.
			vim.cmd("filetype plugin indent on")
			vim.cmd("syntax enable")
			vim.g.vimtex_compiler_method = "tectonic"
			vim.g.vimtex_view_method = "sioyek"
		end,
	},
	{ "folke/neoconf.nvim", cmd = "Neoconf" },
	{ "loctvl842/monokai-pro.nvim" },
	{
		"epwalsh/obsidian.nvim",
		lazy = true,
		event = {
			-- If you want to use the home shortcut '~' here you need to call 'vim.fn.expand'.
			-- E.g. "BufReadPre " .. vim.fn.expand "~" .. "/my-vault/*.md"
			-- refer to `:h file-pattern` for more examples
			"BufReadPre " .. vim.fn.expand("~") .. "/docs/research/thermo/notes/PhD/*.md",
			"BufNewFile " .. vim.fn.expand("~") .. "/docs/research/thermo/notes/PhD/*.md",
		},
		dependencies = {
			-- Required.
			"nvim-lua/plenary.nvim",
		},
		opts = {
			workspaces = {
				{ name = "PhD", path = "~/docs/research/thermo/notes/PhD" },
				{ name = "personal", path = "~/docs/research/thermo/notes/personal" },
			},
		},
	},
	{
		"stevearc/conform.nvim",
		event = { "BufWritePre" },
		cmd = { "ConformInfo" },
		keys = {
			{
				-- Customize or remove this keymap to your liking
				"<leader>f",
				function()
					require("conform").format({ async = true })
				end,
				mode = "",
				desc = "Format buffer",
			},
		},
		-- This will provide type hinting with LuaLS
		---@module "conform"
		---@type conform.setupOpts
		opts = {
			-- Define your formatters
			formatters_by_ft = {
				lua = { "stylua" },
				python = { "isort", "black" },
				javascript = { "prettierd", "prettier", stop_after_first = true },
				fortran = { "wfindent" },
			},
			-- Set default options
			default_format_opts = {
				lsp_format = "fallback",
			},
			-- Set up format-on-save
			format_on_save = { timeout_ms = 500 },
			-- Customize formatters
			formatters = {
				shfmt = { prepend_args = { "-i", "2" } },
				fortran = {},
			},
		},
		init = function()
			-- If you want the formatexpr, here is the place to set it
			vim.o.formatexpr = "v:lua.require'conform'.formatexpr()"
		end,
	},
	{
		"saghen/blink.cmp",
		-- optional: provides snippets for the snippet source
		dependencies = { "rafamadriz/friendly-snippets" },

		-- use a release tag to download pre-built binaries
		version = "1.*",
		-- AND/OR build from source
		-- build = 'cargo build --release',
		-- If you use nix, you can build from source with:
		-- build = 'nix run .#build-plugin',

		---@module 'blink.cmp'
		---@type blink.cmp.Config
		opts = {
			-- 'default' (recommended) for mappings similar to built-in completions (C-y to accept)
			-- 'super-tab' for mappings similar to vscode (tab to accept)
			-- 'enter' for enter to accept
			-- 'none' for no mappings
			--
			-- All presets have the following mappings:
			-- C-space: Open menu or open docs if already open
			-- C-n/C-p or Up/Down: Select next/previous item
			-- C-e: Hide menu
			-- C-k: Toggle signature help (if signature.enabled = true)
			--
			-- See :h blink-cmp-config-keymap for defining your own keymap
			keymap = { preset = "default" },

			appearance = {
				-- 'mono' (default) for 'Nerd Font Mono' or 'normal' for 'Nerd Font'
				-- Adjusts spacing to ensure icons are aligned
				nerd_font_variant = "mono",
			},

			-- (Default) Only show the documentation popup when manually triggered
			completion = { documentation = { auto_show = false } },

			-- Default list of enabled providers defined so that you can extend it
			-- elsewhere in your config, without redefining it, due to `opts_extend`
			sources = {
				default = { "lsp", "path", "snippets", "buffer" },
			},

			-- (Default) Rust fuzzy matcher for typo resistance and significantly better performance
			-- You may use a lua implementation instead by using `implementation = "lua"` or fallback to the lua implementation,
			-- when the Rust fuzzy matcher is not available, by using `implementation = "prefer_rust"`
			--
			-- See the fuzzy documentation for more information
			fuzzy = { implementation = "prefer_rust_with_warning" },
		},
		opts_extend = { "sources.default" },
	},
	{
		"jalvesaq/zotcite",
		dependencies = {
			"nvim-treesitter/nvim-treesitter",
			"nvim-telescope/telescope.nvim",
		},
		config = function()
			require("zotcite").setup({
				-- your options here (see doc/zotcite.txt)
			})
		end,
	},
}
