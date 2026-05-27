import { Feather, Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import AnimatedRe, { FadeInDown, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fonts } from '../../constants/theme';
import { supabase } from '../../lib/supabase';
import { speakReminder } from '../../lib/tts';
import { cancelReminder } from '../../lib/notifications';

// Helper to map category to UI details
const getCategoryDetails = (cat: string) => {
  switch (cat?.toLowerCase()) {
    case 'medicine': return { emoji: '💊', color: colors.primaryLight };
    case 'water': return { emoji: '💧', color: '#B3D4E8' };
    case 'exercise': return { emoji: '🏃', color: colors.successLight };
    case 'doctor': return { emoji: '🏥', color: '#FBF0CE' }; // amberLight equivalent
    default: return { emoji: '✏️', color: colors.border };
  }
};

const SkeletonLoader = () => {
  const opacity = useRef(new Animated.Value(0.4)).current;

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 800, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.4, duration: 800, useNativeDriver: true }),
      ])
    ).start();
  }, [opacity]);

  return (
    <View style={{ gap: 10 }}>
      {[1, 2, 3].map(i => (
        <Animated.View
          key={i}
          style={[styles.reminderCard, { opacity, height: 86, backgroundColor: colors.card }]}
        />
      ))}
    </View>
  );
};

const ReminderItem = ({ item, isToday, onMarkTaken, index }: { item: any, isToday: boolean, onMarkTaken: (id: string) => void, index: number }) => {
  const opacity = useSharedValue(1);
  const translateX = useSharedValue(0);
  const { emoji, color } = getCategoryDetails(item.category);
  
  const timeDate = new Date(item.scheduled_time);
  const timeString = timeDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const [isPlaying, setIsPlaying] = useState(false);
  const ringScale = useSharedValue(1);
  const ringOpacity = useSharedValue(0);

  useEffect(() => {
    if (isPlaying) {
      ringScale.value = 1;
      ringOpacity.value = 0.6;
      ringScale.value = withRepeat(withTiming(1.5, { duration: 1000 }), -1, false);
      ringOpacity.value = withRepeat(withTiming(0, { duration: 1000 }), -1, false);
    } else {
      ringScale.value = 1;
      ringOpacity.value = 0;
    }
  }, [isPlaying]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: translateX.value }]
  }));

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: ringScale.value }],
    opacity: ringOpacity.value,
  }));

  const handlePlay = async () => {
    if (isPlaying) return;
    setIsPlaying(true);
    await speakReminder(item.name, item.language);
    setIsPlaying(false);
  };

  const handleMarkTaken = async () => {
    // Optimistically update DB
    const { error } = await supabase
      .from('reminders')
      .update({ is_completed: true, completed_at: new Date().toISOString() })
      .eq('id', item.id);
      
    if (!error) {
      if (item.notification_id) {
        cancelReminder(item.notification_id).catch(console.error);
      }
      // Fade out and remove
      opacity.value = withTiming(0, { duration: 300 });
      translateX.value = withTiming(400, { duration: 300 });
      setTimeout(() => onMarkTaken(item.id), 300);
    }
  };

  return (
    <AnimatedRe.View entering={FadeInDown.delay(index * 60)}>
      <AnimatedRe.View style={[styles.reminderCard, animatedStyle]}>
        <View style={styles.reminderTop}>
          <View style={styles.reminderLeft}>
            <View style={[styles.emojiCircle, { backgroundColor: color }]}>
              <Text style={styles.emojiText}>{emoji}</Text>
            </View>
            <View style={styles.reminderInfo}>
              <Text style={styles.reminderName}>{item.name}</Text>
              <Text style={styles.reminderTime}>
                {timeString} • {item.repeat_type || 'Once'}
              </Text>
            </View>
          </View>

          <View style={styles.reminderRight}>
            <View style={styles.languagePill}>
              <Text style={styles.languageText}>{item.language?.substring(0, 2).toUpperCase() || 'EN'}</Text>
            </View>
            <View>
              <AnimatedRe.View style={[
                StyleSheet.absoluteFillObject,
                styles.speakerButtonRing,
                ringStyle
              ]} />
              <TouchableOpacity style={styles.speakerButton} onPress={handlePlay}>
                <Ionicons name="volume-high" size={16} color={colors.card} />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        <View style={styles.reminderBottom}>
          <TouchableOpacity onPress={handleMarkTaken}>
            <Text style={styles.markTakenText}>Mark as taken</Text>
          </TouchableOpacity>
          {isToday && <View style={styles.todayDot} />}
        </View>
      </AnimatedRe.View>
    </AnimatedRe.View>
  );
};

export default function HomeScreen() {
  const [todayList, setTodayList] = useState<any[]>([]);
  const [upcomingList, setUpcomingList] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const fetchReminders = async () => {
    setIsLoading(true);
    const { data, error } = await supabase
      .from('reminders')
      .select('*')
      .eq('is_completed', false)
      .order('scheduled_time', { ascending: true });

    if (!error && data) {
      const now = new Date();
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);

      const today: any[] = [];
      const upcoming: any[] = [];

      data.forEach(item => {
        const d = new Date(item.scheduled_time);
        if (d <= todayEnd) {
          today.push(item);
        } else {
          upcoming.push(item);
        }
      });

      setTodayList(today);
      setUpcomingList(upcoming);
    }
    setIsLoading(false);
  };

  useFocusEffect(
    useCallback(() => {
      fetchReminders();
    }, [])
  );

  useEffect(() => {
    const channel = supabase
      .channel(`reminders_changes_${Date.now()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'reminders' },
        (payload) => {
          // Re-fetch on any change to stay synced
          fetchReminders();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const handleRemoveLocal = (id: string) => {
    setTodayList(prev => prev.filter(item => item.id !== id));
    setUpcomingList(prev => prev.filter(item => item.id !== id));
  };

  const totalCount = todayList.length + upcomingList.length;

  const SUMMARY_CARDS = [
    { id: 'today', label: 'Today', count: todayList.length, active: true },
    { id: 'tomorrow', label: 'Upcoming', count: upcomingList.length, active: false },
    { id: 'all', label: 'All', count: totalCount, active: false },
  ];

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.greeting}>Good morning</Text>
          <Text style={styles.title}>Your Reminders</Text>
        </View>
        <TouchableOpacity style={styles.bellButton}>
          <Feather name="bell" size={20} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {/* Summary Cards */}
      <View style={styles.summaryContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.summaryScroll}
        >
          {SUMMARY_CARDS.map((card) => (
            <View
              key={card.id}
              style={[
                styles.summaryCard,
                card.active && styles.summaryCardActive,
              ]}
            >
              <Text
                style={[
                  styles.summaryCount,
                  card.active && styles.summaryCountActive,
                ]}
              >
                {card.count}
              </Text>
              <Text
                style={[
                  styles.summaryLabel,
                  card.active && styles.summaryLabelActive,
                ]}
              >
                {card.label}
              </Text>
            </View>
          ))}
        </ScrollView>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.listContainer}>
        <Text style={styles.sectionLabel}>TODAY</Text>
        {isLoading ? (
          <SkeletonLoader />
        ) : todayList.length > 0 ? (
          todayList.map((item, index) => (
            <ReminderItem key={item.id} item={item} isToday={true} onMarkTaken={handleRemoveLocal} index={index} />
          ))
        ) : (
          <Text style={styles.emptyText}>No reminders for today.</Text>
        )}

        <Text style={[styles.sectionLabel, { marginTop: 24 }]}>UPCOMING</Text>
        {isLoading ? (
          <SkeletonLoader />
        ) : upcomingList.length > 0 ? (
          upcomingList.map((item, index) => (
            <ReminderItem key={item.id} item={item} isToday={false} onMarkTaken={handleRemoveLocal} index={index} />
          ))
        ) : (
          <Text style={styles.emptyText}>No upcoming reminders.</Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginTop: 20,
    marginBottom: 24,
  },
  greeting: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.mutedForeground,
    marginBottom: 4,
  },
  title: {
    fontFamily: fonts.sansMedium,
    fontSize: 28,
    color: colors.foreground,
  },
  bellButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.card,
    justifyContent: 'center',
    alignItems: 'center',
  },
  summaryContainer: {
    marginBottom: 24,
  },
  summaryScroll: {
    paddingHorizontal: 20,
    gap: 12,
  },
  summaryCard: {
    width: 110,
    height: 80,
    borderRadius: 16,
    backgroundColor: colors.card,
    padding: 16,
    justifyContent: 'center',
    marginRight: 12,
  },
  summaryCardActive: {
    backgroundColor: colors.primary,
  },
  summaryCount: {
    fontFamily: fonts.sansBold,
    fontSize: 28,
    color: colors.primary,
    marginBottom: 4,
  },
  summaryCountActive: {
    color: colors.background,
  },
  summaryLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.mutedForeground,
  },
  summaryLabelActive: {
    color: colors.background,
  },
  sectionLabel: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.mutedForeground,
    textTransform: 'uppercase',
    letterSpacing: 2,
    paddingHorizontal: 20,
    marginBottom: 16,
  },
  listContainer: {
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  reminderCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    marginBottom: 10,
  },
  reminderTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  reminderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  emojiCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  emojiText: {
    fontSize: 20,
  },
  reminderInfo: {
    flex: 1,
  },
  reminderName: {
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    color: colors.foreground,
    marginBottom: 2,
  },
  reminderTime: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.mutedForeground,
  },
  reminderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  languagePill: {
    backgroundColor: colors.border,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
  },
  languageText: {
    fontFamily: fonts.sansMedium,
    fontSize: 10,
    color: colors.foreground,
  },
  speakerButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  speakerButtonRing: {
    borderRadius: 16,
    backgroundColor: colors.primary,
  },
  reminderBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  markTakenText: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.success,
  },
  todayDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
  },
  emptyText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.mutedForeground,
    fontStyle: 'italic',
    marginBottom: 10,
  },
});
