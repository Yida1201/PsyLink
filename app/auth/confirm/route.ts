import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { validSupabaseConfig } from "@/lib/supabase/config";
import { authDestination } from "@/lib/supabase/auth-destination";
import { sameOrigin } from "@/lib/psylink/service";

// Token-hash email links (see LOGIN_SETUP.md) land here. Opening the link only
// shows a "continue" page; the one-time token is spent on the POST the person
// makes by pressing the button. Mail scanners (e.g. Outlook Safe Links) fetch
// links with GET, so they can no longer use up the token before the person
// clicks. Token-hash verification also works in a different browser or device.

const TYPES: readonly EmailOtpType[] = ["email", "magiclink", "signup"];
const validToken = (value: string | null): value is string =>
  !!value && /^[A-Za-z0-9_-]{1,256}$/.test(value);
const validType = (value: string | null): value is EmailOtpType =>
  !!value && (TYPES as readonly string[]).includes(value);
// Only "/admin" survives; any other explicit next becomes "/" (never a user URL).
const safeNext = (value: string | null) => (value === null ? null : value === "/admin" ? "/admin" : "/");

const noStore = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
};

function redirect(destination: string) {
  return new NextResponse(null, { status: 303, headers: { Location: destination, ...noStore } });
}

const copy = {
  zh: {
    title: "继续登录 Bloomie",
    body: "为了保护你的账户，请点击下方按钮完成登录。",
    button: "继续登录",
    note: "如果不是你本人发起的登录，可以直接关闭这个页面。",
  },
  en: {
    title: "Continue to Bloomie",
    body: "To keep your account safe, press the button below to finish signing in.",
    button: "Continue",
    note: "If you didn't ask to sign in, you can close this page.",
  },
};

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  if (!validToken(tokenHash) || !validType(type)) return redirect("/?auth=error");
  const next = safeNext(params.get("next"));
  const zh = /^zh\b/i.test(request.headers.get("accept-language") || "");
  const t = zh ? copy.zh : copy.en;
  // Values are validated above to a strict character set; nothing else from
  // the request is echoed into the page.
  const html = `<!doctype html>
<html lang="${zh ? "zh-CN" : "en-US"}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${t.title}</title>
<style>
:root{color-scheme:light dark;--bg:#edece6;--paper:#fbfaf6;--ink:#1f2d28;--ink2:#4f5d55;--line:#d9dbd1;--f1:#3f6c58;--f2:#2f5444;--f3:#213d31;--on:#fbfaf6}
@media (prefers-color-scheme:dark){:root{--bg:#0e1110;--paper:#1a1f1c;--ink:#eef1ea;--ink2:#b6c0b8;--line:#2c3430;--f1:#b0dcc0;--f2:#8fc7a6;--f3:#5e9a78;--on:#0e1110}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font:16px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC",sans-serif}
main{width:min(100%,420px);padding:36px 32px;border-radius:26px;background:var(--paper);border:1px solid var(--line);box-shadow:0 1px 0 rgb(255 255 255/.6) inset,0 30px 60px -30px rgb(0 0 0/.35)}
h1{margin:0 0 10px;font-size:24px;line-height:1.3;letter-spacing:-.01em}p{margin:0;color:var(--ink2)}
button{margin:26px 0 18px;width:100%;min-height:50px;border:0;border-radius:14px;font:inherit;font-weight:600;color:var(--on);cursor:pointer;background:linear-gradient(180deg,var(--f1),var(--f2) 52%,var(--f3));box-shadow:inset 0 1px 0 rgb(255 255 255/.28),0 3px 0 var(--f3),0 10px 20px -8px rgb(0 0 0/.35)}
button:active{transform:translateY(3px);box-shadow:inset 0 2px 6px rgb(0 0 0/.25)}
small{display:block;font-size:13px;color:var(--ink2)}
</style></head><body><main>
<h1>${t.title}</h1><p>${t.body}</p>
<form method="post" action="/auth/confirm">
<input type="hidden" name="token_hash" value="${tokenHash}">
<input type="hidden" name="type" value="${type}">
${next ? `<input type="hidden" name="next" value="${next}">` : ""}
<button type="submit">${t.button}</button>
</form>
<small>${t.note}</small>
</main></body></html>`;
  return new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", ...noStore },
  });
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return redirect("/?auth=error");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirect("/?auth=error");
  }
  const tokenHash = form.get("token_hash");
  const type = form.get("type");
  if (
    typeof tokenHash !== "string" || !validToken(tokenHash) ||
    typeof type !== "string" || !validType(type) ||
    !validSupabaseConfig(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    )
  ) {
    return redirect("/?auth=error");
  }
  const next = form.get("next");
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return redirect("/?auth=expired");
    return redirect(await authDestination(supabase, typeof next === "string" ? safeNext(next) : null));
  } catch {
    // Do not expose authentication tokens or provider errors.
    return redirect("/?auth=error");
  }
}
