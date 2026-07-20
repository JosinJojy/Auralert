import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import * as FileSystem from "expo-file-system";
import { File, Paths } from "expo-file-system";
import type { AudioPlayer } from "expo-audio";
import { supabase } from "./supabase";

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

export function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let bufferLength = base64.length * 0.75,
      len = base64.length, i, p = 0,
      encoded1, encoded2, encoded3, encoded4;

  if (base64[base64.length - 1] === "=") {
    bufferLength--;
    if (base64[base64.length - 2] === "=") {
      bufferLength--;
    }
  }

  const arraybuffer = new ArrayBuffer(bufferLength),
  bytes = new Uint8Array(arraybuffer);

  for (i = 0; i < len; i+=4) {
    encoded1 = chars.indexOf(base64[i]);
    encoded2 = chars.indexOf(base64[i+1]);
    encoded3 = chars.indexOf(base64[i+2]);
    encoded4 = chars.indexOf(base64[i+3]);

    bytes[p++] = (encoded1 << 2) | (encoded2 >> 4);
    if (encoded3 !== 64) {
      bytes[p++] = ((encoded2 & 15) << 4) | (encoded3 >> 2);
    }
    if (encoded4 !== 64) {
      bytes[p++] = ((encoded3 & 3) << 6) | (encoded4 & 63);
    }
  }

  return arraybuffer;
}

export async function generateAndUploadTTS(text: string, language: string, reminderId: string): Promise<string | null> {
  try {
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

    const arrayBuffer = decodeBase64ToArrayBuffer(audioContent);

    const fileName = `reminders/${reminderId}.mp3`;

    const { data, error } = await supabase.storage
      .from('audio')
      .upload(fileName, arrayBuffer, {
        contentType: 'audio/mp3',
        upsert: true
      });

    if (error) {
      throw error;
    }

    const { data: publicUrlData } = supabase.storage
      .from('audio')
      .getPublicUrl(fileName);

    return publicUrlData.publicUrl;
  } catch (error) {
    console.error("Error generating and uploading TTS:", error);
    return null;
  }
}

export async function speakReminder(text: string, language: string, loop: boolean = false, audioUrl?: string | null) {
  try {
    stopSpeaking(); // Stop any currently playing reminder

    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'duckOthers',
    });

    let fileUri = audioUrl;

    if (fileUri) {
      try {
        const urlParts = fileUri.split('/');
        const fileName = urlParts[urlParts.length - 1] || `cached_tts_${Date.now()}.mp3`;
        const localFileUri = FileSystem.documentDirectory + 'auralert_cache_' + fileName;
        
        const fileInfo = await FileSystem.getInfoAsync(localFileUri);
        
        if (!fileInfo.exists) {
          const downloadResult = await FileSystem.downloadAsync(fileUri, localFileUri);
          if (downloadResult.status !== 200) {
            throw new Error(`Download failed with status ${downloadResult.status}`);
          }
        }
        
        fileUri = localFileUri;
      } catch (e) {
        console.warn("Failed to load audioUrl, falling back to TTS generation:", e);
        fileUri = null; 
      }
    }

    if (!fileUri) {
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
      fileUri = file.uri;
    }

    const player = createAudioPlayer(fileUri);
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
