import { useEffect, useEffectEvent, useRef, useState } from "react";

/** Audio activation runs directly from gestures; alerts never replay missed sounds. */
export function useCompletionSound(enabled: boolean) {
  const audio = useRef<AudioContext | undefined>(undefined);
  const [ready, setReady] = useState(false);
  useEffect(
    () => () => {
      void audio.current?.close();
      audio.current = undefined;
    },
    [],
  );

  async function enable() {
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      const running = audio.current.state === "running";
      setReady(running);
      return running;
    } catch {
      setReady(false);
      return false;
    }
  }

  const unlock = useEffectEvent(enable);
  useEffect(() => {
    if (!enabled) return;
    function activate() {
      if (audio.current?.state !== "running") void unlock();
    }
    document.addEventListener("pointerdown", activate);
    document.addEventListener("keydown", activate);
    return () => {
      document.removeEventListener("pointerdown", activate);
      document.removeEventListener("keydown", activate);
    };
  }, [enabled]);

  function tone() {
    const context = audio.current;
    if (context?.state !== "running") {
      setReady(false);
      return false;
    }
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = 660;
      gain.gain.setValueAtTime(0.08, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.2);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.addEventListener(
        "ended",
        () => {
          oscillator.disconnect();
          gain.disconnect();
        },
        { once: true },
      );
      oscillator.start();
      oscillator.stop(context.currentTime + 0.2);
      return true;
    } catch {
      setReady(false);
      return false;
    }
  }

  function play() {
    if (enabled) tone();
  }
  async function preview() {
    return (await enable()) && tone();
  }
  return { ready: enabled && ready, enable, play, preview };
}

export type NotificationAudio = ReturnType<typeof useCompletionSound>;
