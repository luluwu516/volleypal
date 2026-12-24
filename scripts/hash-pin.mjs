#!/usr/bin/env node
/**
 * Fallback for adding an admin from the SQL editor, for when nobody can log
 * in to do it from 管理員與 PIN (/admin/admins) — e.g. a fresh database with
 * no admins yet. Same rules as the app: 6–12 digits, unique (checking
 * uniqueness is on you here).
 *
 * Usage:
 *   node scripts/hash-pin.mjs Alice     # then type the PIN twice; it isn't shown
 *   node scripts/hash-pin.mjs           # asks for the name too
 *
 * The PIN is asked for, never taken as an argument: an argument lands in the
 * shell history (~/.zsh_history) in plain text, and the PIN alone is the
 * login (there are no usernames).
 *
 * Output is an INSERT statement you can paste into the Supabase SQL editor.
 */
import bcrypt from "bcryptjs";
import { createInterface } from "node:readline";

/** Reads one line from the terminal; with `hidden`, what's typed isn't echoed. */
function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // readline echoes through _writeToOutput; let only the prompt through.
      rl._writeToOutput = (s) => {
        if (s.includes(question)) rl.output.write(question);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && /^\d+$/.test(args[0]))) {
  console.error(
    "PIN 不再從參數傳入（會留在 shell 的歷史紀錄裡）。用法：node scripts/hash-pin.mjs <name>，再依提示輸入 PIN。",
  );
  process.exit(1);
}
if (!process.stdin.isTTY) {
  console.error("請在終端機執行，PIN 要用提示輸入。");
  process.exit(1);
}

const name = args[0] || (await ask("名稱："));
if (!name) {
  console.error("名稱不能空白");
  process.exit(1);
}
const pin = await ask("PIN（6–12 位數字，輸入時不會顯示）：", { hidden: true });
if (!/^\d{6,12}$/.test(pin)) {
  console.error("PIN 必須是 6–12 位數字");
  process.exit(1);
}
if ((await ask("再輸入一次 PIN：", { hidden: true })) !== pin) {
  console.error("兩次輸入的 PIN 不一樣");
  process.exit(1);
}

const hash = await bcrypt.hash(pin, 10);
console.log(
  `insert into admins (name, pin_hash) values ('${name.replace(/'/g, "''")}', '${hash}');`,
);
