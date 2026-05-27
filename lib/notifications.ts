import * as Notifications from "expo-notifications";
import { Alert } from "react-native";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function requestPermissions() {
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== "granted") {
    Alert.alert(
      "Permission Required",
      "Enable notifications in your device settings to receive reminders."
    );
  }
}

export async function scheduleReminder(reminder: {
  id: string;
  name: string;
  scheduled_time: string;
  repeat_type: string;
}): Promise<string> {
  const date = new Date(reminder.scheduled_time);
  const hour = date.getHours();
  const minute = date.getMinutes();
  const day = date.getDate();
  const weekday = date.getDay() + 1;

  let trigger: Notifications.NotificationTriggerInput;

  if (reminder.repeat_type === "once") {
    trigger = { type: Notifications.SchedulableTriggerInputTypes.DATE, date };
  } else if (reminder.repeat_type === "daily") {
    trigger = {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour,
      minute,
    };
  } else if (reminder.repeat_type === "weekly") {
    trigger = {
      type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
      weekday,
      hour,
      minute,
    };
  } else {
    trigger = {
      type: Notifications.SchedulableTriggerInputTypes.MONTHLY,
      day,
      hour,
      minute,
    };
  }

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title: reminder.name,
      body: "Time for your reminder — tap to open Auralert",
      sound: true,
      data: { reminderId: reminder.id },
    },
    trigger,
  });

  return notificationId;
}

export async function cancelReminder(notificationId: string) {
  await Notifications.cancelScheduledNotificationAsync(notificationId);
}

export async function cancelAll() {
  await Notifications.cancelAllScheduledNotificationsAsync();
}