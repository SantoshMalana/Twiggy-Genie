"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

/*
 * Voice in and out with the browser's own speech tools: no extra service and
 * no audio sent to our server. Chrome and Edge support listening; most
 * browsers can read aloud. Where a browser cannot, the button is not shown.
 */

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
}

function recognition(): Recognition | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Make = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Make ? new Make() : null;
}

const LANGUAGES = [
  { code: "en-IN", label: "English", short: "EN" },
  { code: "hi-IN", label: "Hindi", short: "हिं" },
] as const;

/** Hold a conversation by voice. Words appear in the box while you speak. */
export function MicButton({
  disabled,
  onWords,
  onDone,
}: {
  disabled: boolean;
  onWords: (text: string) => void;
  onDone: (text: string) => void;
}) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]["code"]>("en-IN");
  const [problem, setProblem] = useState("");
  const current = useRef<Recognition | null>(null);

  useEffect(() => {
    setSupported(recognition() !== null);
    const saved = localStorage.getItem("twiggy-voice-language");
    if (saved === "hi-IN" || saved === "en-IN") setLanguage(saved);
  }, []);

  if (!supported) return null;

  function start() {
    const listen = recognition();
    if (!listen) return;
    listen.lang = language;
    listen.interimResults = true;
    listen.continuous = false;
    let heard = "";
    listen.onresult = (event) => {
      heard = Array.from(event.results).map((result) => result[0]!.transcript).join(" ").trim();
      onWords(heard);
    };
    listen.onerror = (event) => {
      if (event.error === "not-allowed") setProblem("Allow the microphone in your browser to speak to Genie.");
      else if (event.error !== "no-speech" && event.error !== "aborted") setProblem("I could not hear that. Try again.");
    };
    listen.onend = () => {
      setListening(false);
      current.current = null;
      if (heard) onDone(heard);
    };
    setProblem("");
    current.current = listen;
    listen.start();
    setListening(true);
  }

  function switchLanguage() {
    const next = language === "en-IN" ? "hi-IN" : "en-IN";
    setLanguage(next);
    localStorage.setItem("twiggy-voice-language", next);
  }

  return (
    <span className="voice">
      <button
        type="button"
        className={`round ${listening ? "listening" : ""}`}
        disabled={disabled}
        aria-pressed={listening}
        aria-label={listening ? "Stop listening" : `Speak to Genie in ${LANGUAGES.find((l) => l.code === language)!.label}`}
        title={listening ? "Stop listening" : "Speak"}
        onClick={() => (listening ? current.current?.stop() : start())}
      >
        <Icon name="mic" size={19} />
      </button>
      <button
        type="button"
        className="language"
        onClick={switchLanguage}
        aria-label={`Speaking ${LANGUAGES.find((l) => l.code === language)!.label}. Switch language`}
        title="Switch between English and Hindi"
      >
        {LANGUAGES.find((l) => l.code === language)!.short}
      </button>
      {listening && <span className="listening-label" role="status">Listening…</span>}
      {problem && <span className="voice-problem" role="alert">{problem}</span>}
    </span>
  );
}

/** Reads Genie's replies aloud when switched on. The choice is remembered on this device. */
export function useReadAloud() {
  const [supported, setSupported] = useState(false);
  const [on, setOn] = useState(false);
  useEffect(() => {
    setSupported("speechSynthesis" in window);
    setOn(localStorage.getItem("twiggy-read-aloud") === "on");
  }, []);
  const toggle = () => {
    const next = !on;
    setOn(next);
    localStorage.setItem("twiggy-read-aloud", next ? "on" : "off");
    if (!next) window.speechSynthesis.cancel();
  };
  return { supported, on, toggle };
}

export function speak(text: string) {
  const plain = text.replace(/\*\*/g, "").replace(/^[-*•]\s+/gm, "").replace(/₹/g, "rupees ");
  const utterance = new SpeechSynthesisUtterance(plain);
  const hindi = /[\u0900-\u097F]/.test(plain);
  utterance.lang = hindi ? "hi-IN" : "en-IN";
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang === utterance.lang);
  if (voice) utterance.voice = voice;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

export function SpeakerButton({ on, toggle }: { on: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      className={`round ${on ? "on" : ""}`}
      aria-pressed={on}
      aria-label={on ? "Stop reading replies aloud" : "Read replies aloud"}
      title={on ? "Reading replies aloud" : "Read replies aloud"}
      onClick={toggle}
    >
      <Icon name="speaker" size={19} />
    </button>
  );
}
