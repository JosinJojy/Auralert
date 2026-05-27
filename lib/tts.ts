import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import * as FileSystem from "expo-file-system";

const langMap: Record<string, { code: string; name: string }> = {
  English: { code: "en-IN", name: "en-IN-Neural2-A" },
  Malayalam: { code: "ml-IN", name: "ml-IN-Wavenet-A" },
  Hindi: { code: "hi-IN", name: "hi-IN-Neural2-A" },
  Tamil: { code: "ta-IN", name: "ta-IN-Neural2-A" },
  Telugu: { code: "te-IN", name: "te-IN-Standard-A" },
  Kannada: { code: "kn-IN", name: "kn-IN-Standard-A" },
};

export async function speakReminder(text: string, language: string) {
  try {
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      staysActiveInBackground: true,
      shouldDuckAndroid: true,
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
    const fileUri = FileSystem.cacheDirectory + "auralert_tts.mp3";

    await FileSystem.writeAsStringAsync(fileUri, audioContent, {
      encoding: FileSystem.EncodingType.Base64,
    });

    const player = createAudioPlayer(fileUri);
    
    await new Promise<void>((resolve) => {
      const subscription = player.addListener('playbackStatusUpdate', (status: any) => {
        if (status.isLoaded && status.didJustFinish) {
          subscription.remove();
          player.remove();
          resolve();
        }
      });
      player.play();
    });
  } catch (error) {
    console.error("Error playing TTS reminder:", error);
  }
}
