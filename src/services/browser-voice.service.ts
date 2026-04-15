import { Injectable } from '@angular/core';

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionErrorLike {
  error: string;
}

interface SpeakOptions {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

@Injectable({ providedIn: 'root' })
export class BrowserVoiceService {
  private readonly synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
  private recognition: SpeechRecognitionInstance | null = null;
  private voicesLoaded = false;

  get canSpeak(): boolean {
    return typeof window !== 'undefined' && !!this.synth && typeof SpeechSynthesisUtterance !== 'undefined';
  }

  get canListen(): boolean {
    return !!this.getRecognitionCtor();
  }

  speak(text: string, options?: SpeakOptions): void {
    if (!this.canSpeak || !text.trim()) {
      options?.onError?.();
      return;
    }

    this.ensureVoicesLoaded();
    this.stopSpeaking();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = 1;
    utterance.voice = this.getPreferredVoice();
    utterance.onstart = () => options?.onStart?.();
    utterance.onend = () => options?.onEnd?.();
    utterance.onerror = () => options?.onError?.();
    this.synth?.speak(utterance);
  }

  stopSpeaking(): void {
    this.synth?.cancel();
  }

  listenOnce(lang = 'en-US'): Promise<string> {
    const RecognitionCtor = this.getRecognitionCtor();
    if (!RecognitionCtor) {
      return Promise.reject(new Error('Speech recognition is not supported in this browser.'));
    }

    if (this.recognition) {
      this.recognition.stop();
      this.recognition = null;
    }

    return new Promise<string>((resolve, reject) => {
      const recognition = new RecognitionCtor();
      this.recognition = recognition;
      recognition.lang = lang;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      let settled = false;

      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? '';
        settled = true;
        this.recognition = null;
        resolve(transcript);
      };

      recognition.onerror = (event) => {
        settled = true;
        this.recognition = null;
        reject(new Error(event.error || 'Speech recognition failed.'));
      };

      recognition.onend = () => {
        if (!settled) {
          this.recognition = null;
          reject(new Error('No speech was detected.'));
        }
      };

      recognition.start();
    });
  }

  private getRecognitionCtor(): SpeechRecognitionCtor | null {
    if (typeof window === 'undefined') {
      return null;
    }

    const speechWindow = window as typeof window & {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };

    return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
  }

  private ensureVoicesLoaded(): void {
    if (!this.synth || this.voicesLoaded) {
      return;
    }

    this.synth.getVoices();
    this.voicesLoaded = true;
  }

  private getPreferredVoice(): SpeechSynthesisVoice | null {
    if (!this.synth) {
      return null;
    }

    const voices = this.synth.getVoices();
    if (!voices.length) {
      return null;
    }

    const englishVoices = voices.filter(voice => voice.lang?.toLowerCase().startsWith('en'));
    const pool = englishVoices.length ? englishVoices : voices;
    const preferredNames = ['aria', 'jenny', 'guy', 'ana'];

    for (const preferredName of preferredNames) {
      const match = pool.find(voice => voice.name.toLowerCase().includes(preferredName));
      if (match) {
        return match;
      }
    }

    const naturalVoice = pool.find(voice => {
      const name = voice.name.toLowerCase();
      return name.includes('natural') || name.includes('neural');
    });

    if (naturalVoice) {
      return naturalVoice;
    }

    return pool[0] ?? null;
  }
}
