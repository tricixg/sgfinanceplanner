import type { Context } from "grammy";
import { mainMenuKeyboard } from "@/lib/telegram/keyboards";

/** After a save: failing to show the menu must not look like the save failed. */
export async function showMenuAfterSave(ctx: Context): Promise<void> {
  try {
    await showMainMenu(ctx);
  } catch (e) {
    console.error("[telegram] saved, but menu failed", e instanceof Error ? e.message : e);
  }
}

export async function showMainMenu(ctx: Context): Promise<void> {
  await ctx.reply("What would you like to do?", { reply_markup: mainMenuKeyboard() });
}
