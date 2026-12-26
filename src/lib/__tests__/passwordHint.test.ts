import { describe, expect, it } from "vitest";
import { asksPassword } from "../passwordHint";

describe("asksPassword", () => {
  it.each(["Password:", "Password: ", "[sudo] password for me: ", "me@host's password: ", "Enter passphrase for key '/Users/me/.ssh/id_ed25519': ", "Password for 'https://me@github.com': ", "암호: ", "비밀번호:", "Password: ****"])(
    "%s",
    (line) => expect(asksPassword(line)).toBe(true)
  );
  it.each(["$ ", "password: 한글", "echo password", "❯ 비밀번호: 를 바꿔 줘", "Username: ", ""])("not %s", (line) => expect(asksPassword(line)).toBe(false));
});
