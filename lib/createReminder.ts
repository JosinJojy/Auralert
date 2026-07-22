import { supabase } from './supabase';
import { generateAndUploadTTS, generateUUID } from './tts';
import { scheduleReminder } from './notifications';

export type PipelineReminderParams = {
  title: string;
  suggestedTime: string;
  repeatRule: string;
  description?: string;
  suggestedLanguage?: string;
  recipient?: string;
  deliveryModeSuggestion?: string;
};

export async function createReminderPipeline(r: PipelineReminderParams) {
  const [hour, minute] = r.suggestedTime.split(":").map(Number);
  const scheduledTime = new Date();
  scheduledTime.setHours(hour, minute, 0, 0);
  if (scheduledTime < new Date()) {
    scheduledTime.setDate(scheduledTime.getDate() + 1);
  }

  const reminderId = generateUUID();
  const lang = r.suggestedLanguage || "en";
  const audioUrl = await generateAndUploadTTS(r.title, lang, reminderId);
  if (!audioUrl) {
    throw new Error("Audio generation failed for this reminder.");
  }

  const { data, error } = await supabase
    .from("reminders")
    .insert({
      id: reminderId,
      name: r.title,
      category: "Custom",
      scheduled_time: scheduledTime.toISOString(),
      repeat_type: r.repeatRule.toLowerCase(),
      language: lang,
      notes: r.description || "Added from AI",
      recipient: r.recipient || 'Me',
      delivery_mode: (r.deliveryModeSuggestion || 'PHONE').toUpperCase(),
      audio_url: audioUrl,
      hardware_status: 'pending',
    })
    .select()
    .single();

  if (error) throw error;

  const notificationId = await scheduleReminder({
    id: data.id,
    name: data.name,
    scheduled_time: data.scheduled_time,
    repeat_type: data.repeat_type,
  });

  await supabase
    .from("reminders")
    .update({ notification_id: notificationId })
    .eq("id", data.id);

  return data;
}
