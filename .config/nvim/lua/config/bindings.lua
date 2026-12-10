-- Make sure to setup `mapleader` and `maplocalleader` before
-- loading lazy.nvim so that mappings are correct.
-- This is also a good place to setup other settings (vim.opt)
vim.g.mapleader = ","
vim.g.maplocalleader = "\\"

-- Copy visually selected text with Ctrl+c
vim.keymap.set('v', '<C-c>', '"+y')

-- Paste with Ctrl+v in insert mode
vim.keymap.set('i', '<C-v>', '<C-r>+')
