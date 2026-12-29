import { useSyncExternalStore } from "react";

import * as remember from "./remember";

interface InstallPromptEvent extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type InstallState =
  /** Aberto pelo ícone da tela inicial. */
  | "running"
  /** Instalado agora ou antes neste navegador. */
  | "installed"
  /** O navegador oferece a instalação com um toque. */
  | "ready"
  /** Só pelo menu do navegador. */
  | "manual";

const INSTALLED_KEY = "tdc:instalado";
let prompt: InstallPromptEvent | null = null;
let installed = remember.read(INSTALLED_KEY);
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Precisa rodar antes do React: o navegador avisa uma única vez, logo ao carregar a página. */
export function watchInstall(): void {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    prompt = event as InstallPromptEvent;
    // Se o navegador voltou a oferecer, o aplicativo foi removido do aparelho.
    installed = false;
    remember.write(INSTALLED_KEY, false);
    notify();
  });
  window.addEventListener("appinstalled", () => {
    prompt = null;
    installed = true;
    remember.write(INSTALLED_KEY, true);
    notify();
  });
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }
}

export async function install(): Promise<void> {
  const current = prompt;
  if (!current) return;
  // O mesmo convite não pode ser usado duas vezes; se for recusado, resta o menu do navegador.
  prompt = null;
  await current.prompt().catch(() => undefined);
  notify();
}

function currentState(): InstallState {
  if (window.matchMedia("(display-mode: standalone)").matches) return "running";
  if (prompt) return "ready";
  return installed ? "installed" : "manual";
}

export function useInstallState(): InstallState {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, currentState);
}

export type Platform = "android" | "ios" | "desktop";

export function platformOf(userAgent: string): Platform {
  if (/android/i.test(userAgent)) return "android";
  return /iphone|ipad|ipod/i.test(userAgent) ? "ios" : "desktop";
}

export function installSteps(platform: Platform): string[] {
  if (platform === "ios") {
    return [
      "Abra este endereço no Safari.",
      "Toque em Compartilhar (quadrado com seta).",
      "Escolha “Adicionar à Tela de Início” e confirme.",
    ];
  }
  if (platform === "android") {
    return [
      "Abra este endereço no Chrome.",
      "Toque no menu ⋮, no canto superior direito.",
      "Escolha “Adicionar à tela inicial” e depois “Instalar”.",
    ];
  }
  return ["No celular, abra este mesmo endereço no Chrome e volte a esta tela para instalar."];
}
