import "@/global.css";
import { requestPermissions } from "@/lib/notifications";
import {
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_700Bold,
} from "@expo-google-fonts/dm-sans";
import {
  Lora_400Regular,
  Lora_700Bold,
} from "@expo-google-fonts/lora";
import { useFonts } from "expo-font";
import { Stack, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { LogBox } from 'react-native';

LogBox.ignoreLogs([
  'expo-notifications: Android Push notifications',
  '`expo-notifications` functionality is not fully supported in Expo Go',
  '[expo-av]: Expo AV has been deprecated'
]);

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded] = useFonts({
    DMSans:        DMSans_400Regular,
    DMSans_Medium: DMSans_500Medium,
    DMSans_Bold:   DMSans_700Bold,
    Lora:          Lora_400Regular,
    Lora_Bold:     Lora_700Bold,
  });
  const router = useRouter();

  useEffect(() => {
    let foregroundSub = { remove: () => {} };
    let responseSub = { remove: () => {} };
    let cleanup: any;

    async function init() {
      if (loaded) {
        const onboarded = await AsyncStorage.getItem("auralert_onboarded");
        if (onboarded === null) {
          router.replace("/onboarding");
          SplashScreen.hideAsync();
        } else {
          SplashScreen.hideAsync();
          requestPermissions();

          foregroundSub = Notifications.addNotificationReceivedListener(
            (notification) => {
              const data = notification.request.content.data as { 
                reminderId?: string; name?: string; language?: string 
              }
              if (data?.reminderId) {
                router.push('/reminder-alert?id=' + data.reminderId)
              }
            }
          )

          responseSub = Notifications.addNotificationResponseReceivedListener(
            (response) => {
              const data = response.notification.request.content.data as { 
                reminderId?: string; name?: string; language?: string 
              }
              if (data?.reminderId) {
                router.push('/reminder-alert?id=' + data.reminderId)
              }
            }
          )
        }
      }
    }
    init();

    return () => {
      foregroundSub.remove()
      responseSub.remove()
      if (typeof cleanup === 'function') cleanup()
    }
  }, [loaded]);

  if (!loaded) return null;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen 
        name="reminder-alert" 
        options={{ 
          presentation: 'fullScreenModal',
          animation: 'slide_from_bottom',
          headerShown: false,
        }} 
      />
      <Stack.Screen 
        name="plan-review" 
        options={{ 
          presentation: 'fullScreenModal',
          animation: 'slide_from_bottom',
          headerShown: false,
        }} 
      />
      <Stack.Screen name="onboarding" />
    </Stack>
  );
}