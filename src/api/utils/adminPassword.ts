const MIN_LENGTH = 8;
const MAX_LENGTH = 32;

// The web UI escapes other symbols before sending, and how the MiFi stores
// those is unknown: the saved password could differ from the one typed.
const ALLOWED = /^[A-Za-z0-9!@#$%*+\-_.?]*$/;

export const ADMIN_PASSWORD_RULES = `${MIN_LENGTH} to ${MAX_LENGTH} characters, with a small letter, a capital and a number. Symbols you can use: ! @ # $ % * + - _ . ?`;

// The web UI calls a password weak when over two thirds of it is runs like "111".
function isRepetitive(password: string): boolean {
  const runs = password.match(/(.)\1+/g) ?? [];
  return runs.join("").length / password.length > 2 / 3;
}

export function adminPasswordProblem(
  password: string,
  current: string,
): string | null {
  if (!ALLOWED.test(password)) {
    return "Use only letters, numbers and ! @ # $ % * + - _ . ?";
  }
  if (password.length < MIN_LENGTH) {
    return `Use at least ${MIN_LENGTH} characters`;
  }
  if (password.length > MAX_LENGTH) {
    return `Use at most ${MAX_LENGTH} characters`;
  }
  if (
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    return "Include a small letter, a capital and a number";
  }
  if (isRepetitive(password)) return "Too many repeated characters";
  if (password === current) return "That's already the password";
  return null;
}
