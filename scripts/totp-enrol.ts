import { generateTotpSecret, totpUri } from "../backend/totp.js";

function argument(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const account = argument("account", process.env.USERNAME || process.env.USER || "administrator");
const issuer = argument("issuer", "SkyGuard AI");
const secret = generateTotpSecret();

console.log("SkyGuard administrator TOTP enrolment");
console.log(`Account: ${account}`);
console.log(`Secret:  ${secret}`);
console.log(`URI:     ${totpUri(secret, account, issuer)}`);
console.log("");
console.log("Add the secret to the backend environment, then restart it:");
console.log(`  SKYGUARD_TOTP_SECRET=${secret}`);
console.log("Administrator sign-in will then require a 6-digit code. Operators are unaffected.");
