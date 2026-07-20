import { Audio } from 'expo-av';
import * as Notifications from 'expo-notifications';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fonts } from '../constants/theme';
import { cancelReminder } from '../lib/notifications';
import { supabase } from '../lib/supabase';
import { speakReminder, stopSpeaking } from '../lib/tts';

interface Reminder {
  id: string;
  name: string;
  language: string;
  repeat_type: string;
  notification_id: string;
  is_completed: boolean;
  completed_at: string | null;
  category: string;
  audio_url: string | null;
}

export default function ReminderAlertScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [reminder, setReminder] = useState<Reminder | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const slideAnim = useRef(new Animated.Value(60)).current;
  const pulseAnim1 = useRef(new Animated.Value(1)).current;
  const pulseOpacity1 = useRef(new Animated.Value(0.7)).current;
  const pulseAnim2 = useRef(new Animated.Value(1)).current;
  const pulseOpacity2 = useRef(new Animated.Value(0.7)).current;
  const snoozeScale = useRef(new Animated.Value(1)).current;
  const doneScale = useRef(new Animated.Value(1)).current;
  const clusterPulseAnim = useRef(new Animated.Value(1)).current;

  const pulseAnimationRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    async function fetchReminder() {
      if (!id) return;
      const { data, error } = await supabase
        .from('reminders')
        .select('*')
        .eq('id', id)
        .single();
        
      if (data) {
        setReminder(data);
      }
    }
    fetchReminder();
  }, [id]);

  useEffect(() => {
    Animated.spring(slideAnim, { toValue: 0, tension: 65, friction: 11, useNativeDriver: true }).start();

    // Continuous breathing scale for the whole cluster
    Animated.loop(
      Animated.sequence([
        Animated.timing(clusterPulseAnim, {
          toValue: 1.05,
          duration: 1500,
          useNativeDriver: true,
        }),
        Animated.timing(clusterPulseAnim, {
          toValue: 1.0,
          duration: 1500,
          useNativeDriver: true,
        }),
      ])
    ).start();

    // Helper to start a ripple wave
    const startRipple = (scale: Animated.Value, opacity: Animated.Value, delay: number) => {
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.parallel([
            Animated.timing(scale, {
              toValue: 2.0,
              duration: 2000,
              useNativeDriver: true,
            }),
            Animated.timing(opacity, {
              toValue: 0,
              duration: 2000,
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.timing(scale, {
              toValue: 1.0,
              duration: 0,
              useNativeDriver: true,
            }),
            Animated.timing(opacity, {
              toValue: 0.7,
              duration: 0,
              useNativeDriver: true,
            }),
          ]),
        ])
      ).start();
    };

    // Staggered double-ripple wave loops
    startRipple(pulseAnim1, pulseOpacity1, 0);
    startRipple(pulseAnim2, pulseOpacity2, 1000);
  }, []);

  const handleSpeak = async (rem: Reminder) => {
    try {
      setIsPlaying(true);
      await speakReminder(rem.name, rem.language, true, rem.audio_url);
    } catch (e) {
      console.error(e);
    } finally {
      setIsPlaying(false);
    }
  };

  useEffect(() => {
    if (reminder) {
      handleSpeak(reminder);
    }
    return () => {
      stopSpeaking();
    };
  }, [reminder]);

  const handleSnoozePressIn = () => {
    Animated.spring(snoozeScale, { toValue: 0.96, useNativeDriver: true }).start();
  };
  const handleSnoozePressOut = () => {
    Animated.spring(snoozeScale, { toValue: 1.0, useNativeDriver: true }).start();
  };

  const handleDonePressIn = () => {
    Animated.spring(doneScale, { toValue: 0.96, useNativeDriver: true }).start();
  };
  const handleDonePressOut = () => {
    Animated.spring(doneScale, { toValue: 1.0, useNativeDriver: true }).start();
  };

  const onSnooze = async () => {
    stopSpeaking();
    if (!reminder) return;
    try {
      if (reminder.notification_id) {
        await cancelReminder(reminder.notification_id);
      }
      const snoozeDate = new Date(Date.now() + 10 * 60 * 1000);
      const newNotificationId = await Notifications.scheduleNotificationAsync({
        content: {
          title: reminder.name,
          body: 'Snoozed reminder — time to act!',
          sound: true,
          data: { reminderId: reminder.id, name: reminder.name, language: reminder.language }
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: snoozeDate }
      });
      
      await supabase.from('reminders').update({ notification_id: newNotificationId }).eq('id', reminder.id);
      router.back();
    } catch (e) {
      console.error(e);
    }
  };

  const onDone = async () => {
    stopSpeaking();
    if (!reminder) return;
    try {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
      await supabase.from('reminders').update({ is_completed: true, completed_at: new Date().toISOString() }).eq('id', reminder.id);
      if (reminder.notification_id) {
        await cancelReminder(reminder.notification_id);
      }
      router.replace('/(tabs)');
    } catch (e) {
      console.error(e);
    }
  };

  if (!reminder) {
    return (
      <View style={[styles.container, styles.centerAll]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const getCategoryEmoji = (category: string) => {
    const map: Record<string, string> = {
      Medicine: '💊',
      Water: '💧',
      Exercise: '🏃',
      Doctor: '🏥',
      Custom: '✦'
    };
    return map[category] || '✦';
  };

  const now = new Date();
  const timeString = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dateString = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <SafeAreaView style={styles.container}>
      <Animated.View style={[styles.content, { transform: [{ translateY: slideAnim }] }]}>
        
        <View style={styles.topSection}>
          <Text style={styles.timeText}>{timeString}</Text>
          <Text style={styles.dateText}>{dateString}</Text>
 
          <Animated.View style={[styles.circleCluster, { transform: [{ scale: clusterPulseAnim }] }]}>
            <Animated.View style={[styles.outerPulse, { transform: [{ scale: pulseAnim1 }], opacity: pulseOpacity1 }]} />
            <Animated.View style={[styles.outerPulse, { transform: [{ scale: pulseAnim2 }], opacity: pulseOpacity2 }]} />
            <View style={styles.innerCircle}>
              <Text style={styles.emojiText}>{getCategoryEmoji(reminder.category)}</Text>
            </View>
          </Animated.View>

          <View style={styles.reminderInfoContainer}>
            <Text style={styles.reminderName}>{reminder.name}</Text>
            <Text style={styles.reminderSubtitle}>{reminder.repeat_type} · {reminder.language}</Text>

            <View style={styles.statusContainer}>
              {isPlaying ? (
                <Pressable onPress={stopSpeaking}>
                  <View style={styles.playingStatus}>
                    <View style={styles.greenDot} />
                    <Text style={styles.playingText}>Speaking... (Tap to stop)</Text>
                  </View>
                </Pressable>
              ) : (
                <Pressable onPress={() => handleSpeak(reminder)}>
                  <Text style={styles.replayText}>Tap speaker to replay</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>

        <View style={styles.bottomSection}>
          <Animated.View style={{ transform: [{ scale: snoozeScale }] }}>
            <TouchableOpacity
              style={styles.snoozeButton}
              activeOpacity={1}
              onPressIn={handleSnoozePressIn}
              onPressOut={handleSnoozePressOut}
              onPress={onSnooze}
            >
              <Text style={styles.buttonIcon}>🕐</Text>
              <Text style={styles.snoozeText}>Snooze 10 min</Text>
            </TouchableOpacity>
          </Animated.View>

          <Animated.View style={{ transform: [{ scale: doneScale }] }}>
            <TouchableOpacity
              style={styles.doneButton}
              activeOpacity={1}
              onPressIn={handleDonePressIn}
              onPressOut={handleDonePressOut}
              onPress={onDone}
            >
              <Text style={styles.doneIcon}>✓</Text>
              <Text style={styles.doneText}>Mark as Done</Text>
            </TouchableOpacity>
          </Animated.View>
        </View>
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background || '#F0F8FF',
  },
  centerAll: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    flex: 1,
  },
  topSection: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeText: {
    fontFamily: fonts.serif,
    fontSize: 48,
    color: colors.foreground,
  },
  dateText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.mutedForeground,
  },
  circleCluster: {
    marginTop: 32,
    alignItems: 'center',
    justifyContent: 'center',
    width: 180,
    height: 180,
  },
  outerPulse: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: colors.primaryLight || '#D1FAE5',
  },
  innerCircle: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: colors.primary || '#22C55E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiText: {
    fontSize: 52,
  },
  reminderInfoContainer: {
    marginTop: 32,
    alignItems: 'center',
  },
  reminderName: {
    fontFamily: fonts.serif,
    fontSize: 28,
    color: colors.foreground,
    textAlign: 'center',
  },
  reminderSubtitle: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.mutedForeground,
    marginTop: 4,
  },
  statusContainer: {
    marginTop: 12,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  playingStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  greenDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary || '#22C55E',
  },
  playingText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.primary || '#22C55E',
  },
  replayText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.mutedForeground,
  },
  bottomSection: {
    paddingHorizontal: 24,
    paddingBottom: 32,
    gap: 12,
  },
  snoozeButton: {
    width: '100%',
    height: 56,
    borderRadius: 16,
    backgroundColor: colors.card || '#FFFFFF',
    borderWidth: 1.5,
    borderColor: colors.border || '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  snoozeText: {
    fontFamily: fonts.sansMedium,
    fontSize: 16,
    color: colors.foreground,
  },
  buttonIcon: {
    fontSize: 20,
  },
  doneButton: {
    width: '100%',
    height: 56,
    borderRadius: 16,
    backgroundColor: colors.primary || '#22C55E',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  doneIcon: {
    fontSize: 20,
    color: colors.primaryForeground || '#FFFFFF',
  },
  doneText: {
    fontFamily: fonts.sansBold,
    fontSize: 16,
    color: colors.primaryForeground || '#FFFFFF',
  },
});
