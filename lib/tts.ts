import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { File, Paths } from "expo-file-system";
import type { AudioPlayer } from "expo-audio";

const langMap: Record<string, { code: string; name: string }> = {
  English: { code: "en-IN", name: "en-IN-Neural2-A" },
  Malayalam: { code: "ml-IN", name: "ml-IN-Wavenet-A" },
  Hindi: { code: "hi-IN", name: "hi-IN-Neural2-A" },
  Tamil: { code: "ta-IN", name: "ta-IN-Neural2-A" },
  Telugu: { code: "te-IN", name: "te-IN-Standard-A" },
  Kannada: { code: "kn-IN", name: "kn-IN-Standard-A" },
};

let currentPlayer: AudioPlayer | null = null;
let stopCurrentPromise: (() => void) | null = null;

export function stopSpeaking() {
  if (currentPlayer) {
    currentPlayer.remove();
    currentPlayer = null;
  }
  if (stopCurrentPromise) {
    stopCurrentPromise();
    stopCurrentPromise = null;
  }
}

export async function speakReminder(text: string, language: string, loop: boolean = false) {
  try {
    stopSpeaking(); // Stop any currently playing reminder

    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'duckOthers',
    });

    const apiKey = process.env.EXPO_PUBLIC_GOOGLE_TTS_KEY;
    if (!apiKey) {
      throw new Error("Missing Google TTS API Key");
    }

    const langConfig = langMap[language] || langMap["English"];

    const response = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: { text },
          voice: {
            languageCode: langConfig.code,
            name: langConfig.name,
            ssmlGender: "FEMALE",
          },
          audioConfig: { audioEncoding: "MP3", speakingRate: 0.95 },
        }),
      }
    );

    const result = await response.json();
    if (result.error) {
      throw new Error(`TTS API Error: ${result.error.message}`);
    }

    const audioContent = result.audioContent;
    const file = new File(Paths.cache, "auralert_tts.mp3");

    file.write(audioContent, {
      encoding: 'base64',
    });

    const player = createAudioPlayer(file.uri);
    currentPlayer = player;
    
    if (loop) {
      player.loop = false;
      player.play();
      
      let isLoopingActive = true;
      let loopTimeout: ReturnType<typeof setTimeout> | null = null;
      
      await new Promise<void>((resolve) => {
        const subscription = player.addListener('playbackStatusUpdate', (status: any) => {
          if (status.isLoaded && status.didJustFinish && isLoopingActive) {
            loopTimeout = setTimeout(() => {
              if (isLoopingActive && currentPlayer === player) {
                player.seekTo(0);
                player.play();
              }
            }, 2500); // 2.5 second pause between loops
          }
        });

        stopCurrentPromise = () => {
          isLoopingActive = false;
          if (loopTimeout) clearTimeout(loopTimeout);
          subscription.remove();
          resolve();
        };
      });
    } else {
      player.play();
      
      await new Promise<void>((resolve) => {
        const subscription = player.addListener('playbackStatusUpdate', (status: any) => {
          if (status.isLoaded && status.didJustFinish) {
            subscription.remove();
            stopSpeaking();
            resolve();
          }
        });
        stopCurrentPromise = () => {
          subscription.remove();
          resolve();
        };
      });
    }
  } catch (error) {
    console.error("Error playing TTS reminder:", error);
  }
}
