#!/usr/bin/env node
/**
 * CLI：给 dsh-whale-widget 的客户端脚本打「任务完成语音即时静音」补丁。
 *
 *   node tools/patch-whale.mjs                  # 查看状态（默认）
 *   node tools/patch-whale.mjs --apply          # 打补丁（首次留 .orig 备份）
 *   node tools/patch-whale.mjs --revert         # 还原
 *   node tools/patch-whale.mjs --profile <dir>  # 指定 profile 目录
 *
 * 定位顺序：--profile → $DSH_PROFILE_DIR → $DSH_HOME/profiles/$DSH_PROFILE → ~/.dsh/profiles/desktop
 * 插件启动时也会自己调一次 apply()（config.patchWhaleVoice），所以这个脚本主要用于排障。
 */

import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, check, revert, sizeOf } from '../whale.js'

const argv = process.argv.slice(2)
const profileAt = argv.indexOf('--profile')
if (profileAt >= 0 && argv[profileAt + 1]) process.env.DSH_PROFILE_DIR = resolve(argv[profileAt + 1])

const mode = argv.includes('--apply') ? 'apply' : argv.includes('--revert') ? 'revert' : 'check'
const result = mode === 'apply' ? apply() : mode === 'revert' ? revert() : check()
console.log(JSON.stringify({ mode, size: sizeOf(result.path), self: fileURLToPath(import.meta.url), ...result }, null, 2))
process.exit(result.ok === false ? 1 : 0)