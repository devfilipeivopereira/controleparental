/** Preferências deste aparelho. Com o armazenamento bloqueado, só deixam de ser lembradas. */
export function read(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function write(key: string, value: boolean): void {
  try {
    if (value) window.localStorage.setItem(key, "1");
    else window.localStorage.removeItem(key);
  } catch {
    // Sem armazenamento, segue sem lembrar.
  }
}
