import { colors, fonts } from '@/constants/theme'
import { cancelReminder } from '@/lib/notifications'
import { supabase } from '@/lib/supabase'
import { speakReminder } from '@/lib/tts'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Haptics from 'expo-haptics'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Animated, Dimensions, Keyboard, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, TouchableWithoutFeedback, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Circle, Path, Rect, Svg } from 'react-native-svg'

const SCREEN_WIDTH = Dimensions.get('window').width
const AnimatedCircle = Animated.createAnimatedComponent(Circle)

function getAvatarColor(name: string): {
  bg: string; border: string; text: string; initial: string
} {
  const palette = [
    '#22C55E', '#0EA5E9', '#F59E0B', '#EF4444',
    '#8B5CF6', '#EC4899', '#14B8A6', '#F97316'
  ]
  if (!name || name.length === 0) {
    return { bg: '#E5E7EB', border: '#D1D5DB', text: '#6B7280', initial: '?' }
  }
  const color = palette[name.charCodeAt(0) % palette.length]
  return {
    bg:      color + '22',
    border:  color + '66',
    text:    color,
    initial: name[0].toUpperCase()
  }
}

type Reminder = {
  id: string
  name: string
  category: string
  scheduled_time: string
  repeat_type: string
  language: string
  is_completed: boolean
  completed_at: string | null
  notification_id: string | null
  recipient: string
  delivery_mode: 'PHONE' | 'HARDWARE' | 'BOTH'
  audio_url: string | null
  hardware_status: 'pending' | 'playing' | 'clicked' | 'missed'
}

type UrgencyGroup = 'overdue' | 'imminent' | 'today' | 'upcoming' | 'done'

type GroupedReminders = {
  overdue:  Reminder[]
  imminent: Reminder[]
  today:    Reminder[]
  upcoming: Reminder[]
  done:     Reminder[]
}

const MINI_RING_R = 20
const MINI_RING_STROKE = 4
const MINI_RING_CIRC = 2 * Math.PI * MINI_RING_R

const SWIPE_COMPLETE_THRESHOLD = 80
const SWIPE_DELETE_THRESHOLD = -80

const TAB_BAR_HEIGHT = Platform.OS === 'ios' ? 84 : 68

const CATEGORY_META: Record<string, { emoji: string; bgColor: string; accentColor: string }> = {
  Medicine: { emoji: '💊', bgColor: '#D1FAE5', accentColor: '#22C55E' },
  Water:    { emoji: '💧', bgColor: '#E0F2FE', accentColor: '#0EA5E9' },
  Exercise: { emoji: '🏃', bgColor: '#FEF3C7', accentColor: '#F59E0B' },
  Doctor:   { emoji: '🏥', bgColor: '#FEE2E2', accentColor: '#EF4444' },
  Custom:   { emoji: '✦',  bgColor: '#F3F4F6', accentColor: '#6B7280' },
}

function getCategoryMeta(category: string) {
  if (!category) return CATEGORY_META.Custom
  const clean = category.trim().toLowerCase()
  if (clean === 'medicine' || clean === 'meds') return CATEGORY_META.Medicine
  if (clean === 'water' || clean === 'hydration') return CATEGORY_META.Water
  if (clean === 'exercise' || clean === 'workout' || clean === 'run') return CATEGORY_META.Exercise
  if (clean === 'doctor' || clean === 'clinic' || clean === 'appointment') return CATEGORY_META.Doctor
  return CATEGORY_META.Custom
}

const URGENCY_STYLE: Record<string, {
  borderColor: string; bgColor: string;
  dotColor: string; labelText: string; labelColor: string
}> = {
  overdue:  { borderColor: '#EF4444', bgColor: '#FEF2F2', dotColor: '#EF4444', labelText: 'Overdue',  labelColor: '#EF4444' },
  imminent: { borderColor: '#F59E0B', bgColor: '#FFFBEB', dotColor: '#F59E0B', labelText: 'Due soon', labelColor: '#D97706' },
  today:    { borderColor: '#E5E7EB', bgColor: '#FFFFFF', dotColor: '#22C55E', labelText: '',          labelColor: '' },
  upcoming: { borderColor: '#E5E7EB', bgColor: '#FFFFFF', dotColor: '#9CA3AF', labelText: 'Upcoming',  labelColor: '#9CA3AF' },
  done:     { borderColor: '#E5E7EB', bgColor: '#F9FAFB', dotColor: '#22C55E', labelText: 'Done',      labelColor: '#22C55E' },
}

function getTimeContext(hour: number): {
  greeting: string; tintColor: string; periodLabel: string
} {
  if (hour >= 5  && hour < 12) return { greeting: 'Good morning',   tintColor: '#FFFBEB', periodLabel: 'Morning'   }
  if (hour >= 12 && hour < 17) return { greeting: 'Good afternoon', tintColor: '#F0F8FF', periodLabel: 'Afternoon' }
  if (hour >= 17 && hour < 21) return { greeting: 'Good evening',   tintColor: '#FFF7ED', periodLabel: 'Evening'   }
  return                               { greeting: 'Good night',     tintColor: '#F0F4FF', periodLabel: 'Night'     }
}

function getUrgencyGroup(reminder: Reminder, now: Date): UrgencyGroup {
  if (reminder.is_completed) return 'done'
  const t = new Date(reminder.scheduled_time)
  const diffMin = (t.getTime() - now.getTime()) / 60000
  const isToday = t.toDateString() === now.toDateString()
  if (diffMin < 0 && isToday) return 'overdue'
  if (diffMin >= 0 && diffMin <= 30 && isToday) return 'imminent'
  if (isToday) return 'today'
  return 'upcoming'
}

function formatCountdown(scheduledTime: string, now: Date): string {
  const diffMin = Math.round((new Date(scheduledTime).getTime() - now.getTime()) / 60000)
  if (diffMin < -60) return `${Math.abs(Math.round(diffMin / 60))}h overdue`
  if (diffMin < 0) return `${Math.abs(diffMin)} min overdue`
  if (diffMin === 0) return 'Right now'
  if (diffMin < 60) return `in ${diffMin} min`
  if (diffMin < 120) return 'in 1 hr'
  return `in ${Math.round(diffMin / 60)} hrs`
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  let h = d.getHours(), m = d.getMinutes()
  const ampm = h >= 12 ? 'PM' : 'AM'
  h = h % 12 || 12
  return `${h}:${String(m).padStart(2, '0')} ${ampm}`
}

const StatsIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M18 20V10M12 20V4M6 20V14"
      stroke={color}
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
)

const BellIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"
      stroke={color}
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
)

const CalendarIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Rect x={3} y={4} width={18} height={18} rx={2} ry={2} />
    <Path d="M16 2v4M8 2v4M3 10h18" />
  </Svg>
)

const GearIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M12 15a3 3 0 100-6 3 3 0 000 6z" />
    <Path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z" />
  </Svg>
)

const UserIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" />
    <Circle cx={12} cy={7} r={4} />
  </Svg>
)

const GlobeIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Circle cx={12} cy={12} r={10} />
    <Path d="M2 12h20M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
  </Svg>
)

const InfoIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Circle cx={12} cy={12} r={10} />
    <Path d="M12 16v-4M12 8h.01" />
  </Svg>
)

const TrashIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2M10 11v6M14 11v6" />
  </Svg>
)

const CheckIcon = ({ size = 20, color = colors.foreground }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M20 6L9 17l-5-5" />
  </Svg>
)

const CheckCircleIcon = ({ size = 20, color = colors.success }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M22 11.08V12a10 10 0 11-5.93-9.14" />
    <Path d="M22 4L12 14.01l-3-3" />
  </Svg>
)

const AlertTriangleIcon = ({ size = 20, color = colors.warning }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
    <Path d="M12 9v4" />
    <Path d="M12 17h.01" />
  </Svg>
)

const SpeakerIcon = ({ size = 20, color = colors.foreground, active = false }: { size?: number; color?: string; active?: boolean }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M11 5L6 9H2v6h4l5 4V5z" />
    {active ? (
      <Path d="M15.54 8.46a5 5 0 010 7.07M19.07 4.93a10 10 0 010 14.14" />
    ) : (
      <Path d="M15.54 8.46a5 5 0 010 7.07" strokeOpacity={0.4} />
    )}
  </Svg>
)

const SectionHeader = ({ icon, label, count }: { icon: React.ReactNode; label: string; count: number }) => (
  <View style={styles.sectionHeaderContainer}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
      {typeof icon === 'string' ? (
        <Text style={styles.sectionHeaderIconText}>{icon} {label}</Text>
      ) : (
        <>
          {icon}
          <Text style={[styles.sectionHeaderIconText, { marginLeft: 0 }]}>{label}</Text>
        </>
      )}
    </View>
    <View style={styles.sectionBadge}>
      <Text style={styles.sectionBadgeText}>{count}</Text>
    </View>
  </View>
)

const ReminderCard = ({
  reminder,
  now,
  urgency,
  onMarkDone,
  onDelete,
  onSpeak,
  isSpeaking
}: {
  reminder: Reminder;
  now: Date;
  urgency: UrgencyGroup;
  onMarkDone: (r: Reminder) => void;
  onDelete: (r: Reminder) => void;
  onSpeak: (r: Reminder) => void;
  isSpeaking: boolean;
}) => {
  const translateX = useRef(new Animated.Value(0)).current
  const cardOpacity = useRef(new Animated.Value(urgency === 'done' ? 0.7 : 1)).current
  const categoryMeta = getCategoryMeta(reminder.category)

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 8,
      onPanResponderMove: (_, g) => translateX.setValue(g.dx),
      onPanResponderRelease: (_, g) => {
        if (g.dx > SWIPE_COMPLETE_THRESHOLD) {
          Animated.parallel([
            Animated.timing(translateX, { toValue: SCREEN_WIDTH, duration: 250, useNativeDriver: true }),
            Animated.timing(cardOpacity, { toValue: 0, duration: 250, useNativeDriver: true }),
          ]).start(() => onMarkDone(reminder))
        } else if (g.dx < SWIPE_DELETE_THRESHOLD) {
          Animated.spring(translateX, { toValue: 0, useNativeDriver: true }).start()
          onDelete(reminder)
        } else {
          Animated.spring(translateX, {
            toValue: 0, tension: 80, friction: 12, useNativeDriver: true
          }).start()
        }
      }
    })
  ).current

  return (
    <View style={styles.reminderCardContainer}>
      <Animated.View style={[styles.cardBackground, styles.cardBackgroundDone, { opacity: translateX.interpolate({ inputRange: [0, 20, 21], outputRange: [0, 0, 1], extrapolate: 'clamp' }) }]}>
        <Text style={styles.cardBackgroundText}>✓ Done</Text>
      </Animated.View>
      <Animated.View style={[styles.cardBackground, styles.cardBackgroundDelete, { opacity: translateX.interpolate({ inputRange: [-21, -20, 0], outputRange: [1, 0, 0], extrapolate: 'clamp' }) }]}>
        <Text style={styles.cardBackgroundText}>✗ Delete</Text>
      </Animated.View>

      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.reminderCardInner,
          {
            backgroundColor: URGENCY_STYLE[urgency].bgColor,
            borderColor: URGENCY_STYLE[urgency].borderColor,
            transform: [{ translateX }],
            opacity: cardOpacity
          }
        ]}
      >
        <View style={[styles.categoryCircle, { backgroundColor: categoryMeta.bgColor }]}>
          <Text style={styles.categoryEmoji}>{categoryMeta.emoji}</Text>
        </View>

        <View style={styles.reminderInfo}>
          {(urgency === 'overdue' || urgency === 'imminent') && (
            <View style={{ flexDirection: 'row' }}>
              <View style={[styles.urgencyPill, { backgroundColor: URGENCY_STYLE[urgency].bgColor, borderColor: URGENCY_STYLE[urgency].labelColor }]}>
                <Text style={[styles.urgencyPillText, { color: URGENCY_STYLE[urgency].labelColor }]}>{URGENCY_STYLE[urgency].labelText}</Text>
              </View>
            </View>
          )}

          <Text style={[styles.reminderName, reminder.is_completed && styles.reminderNameCompleted]}>
            {reminder.name}
          </Text>

          <View style={styles.reminderBottomRow}>
            <Text style={styles.reminderTimeText}>{formatTime(reminder.scheduled_time)}</Text>
            <View style={styles.dotSeparator} />
            <Text style={[
              styles.countdownText,
              {
                color: urgency === 'overdue' ? colors.destructive :
                       urgency === 'imminent' ? colors.warning :
                       colors.mutedForeground
              }
            ]}>
              {formatCountdown(reminder.scheduled_time, now)}
            </Text>
            {urgency !== 'done' && (
              <View style={styles.languageBadge}>
                <Text style={styles.languageBadgeText}>{reminder.language}</Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.actionsColumn}>
          <TouchableOpacity
            style={[styles.speakerBtn, isSpeaking ? styles.speakerBtnActive : styles.speakerBtnInactive]}
            onPress={() => onSpeak(reminder)}
            disabled={reminder.is_completed}
          >
            <SpeakerIcon
              size={16}
              color={isSpeaking ? colors.primary : colors.foreground}
              active={isSpeaking}
            />
          </TouchableOpacity>

          {(urgency !== 'done' && urgency !== 'upcoming') && (
            <TouchableOpacity style={styles.checkmarkBtn} onPress={() => onMarkDone(reminder)}>
              <CheckIcon size={16} color="white" />
            </TouchableOpacity>
          )}
        </View>
      </Animated.View>
    </View>
  )
}

const HeroCard = ({
  grouped,
  now,
  onMarkDone,
  timeContext,
  heroScaleAnim,
  displayRingPct,
  ringAnim
}: {
  grouped: GroupedReminders;
  now: Date;
  onMarkDone: (r: Reminder) => void;
  timeContext: { greeting: string; tintColor: string; periodLabel: string };
  heroScaleAnim: Animated.Value;
  displayRingPct: number;
  ringAnim: Animated.Value;
}) => {
  const router = useRouter()
  const nextActionable = [...grouped.overdue, ...grouped.imminent][0] ?? [...grouped.today][0] ?? null
  const todayReminders = [...grouped.overdue, ...grouped.imminent, ...grouped.today, ...grouped.done]
  const totalToday = todayReminders.length
  const takenToday = grouped.done.length
  const allDoneToday = totalToday > 0 && takenToday === totalToday
  const noRemindersAtAll = totalToday === 0 && grouped.upcoming.length === 0

  const ringSvg = (
    <Svg width={52} height={52}>
      <Circle cx={26} cy={26} r={MINI_RING_R} stroke={colors.border} strokeWidth={MINI_RING_STROKE} fill="none" />
      <AnimatedCircle
        cx={26} cy={26} r={MINI_RING_R}
        stroke={displayRingPct >= 80 ? colors.primary : displayRingPct >= 50 ? colors.warning : colors.destructive}
        strokeWidth={MINI_RING_STROKE} fill="none"
        strokeDasharray={`${MINI_RING_CIRC} ${MINI_RING_CIRC}`}
        strokeDashoffset={ringAnim.interpolate({
          inputRange: [0, 100],
          outputRange: [MINI_RING_CIRC, 0]
        })}
        strokeLinecap="round"
        rotation="-90" origin="26, 26"
      />
    </Svg>
  )

  const ringOverlay = (
    <View style={styles.heroRingOverlay}>
      <Text style={styles.heroRingText}>{displayRingPct}%</Text>
    </View>
  )

  if (noRemindersAtAll) {
    return (
      <View style={[styles.heroCardOuter, { backgroundColor: '#FFFFFF', borderHeight: 1, borderColor: colors.border }]}>
        <View style={styles.heroCentered}>
          <Text style={{ fontSize: 48 }}>🔔</Text>
          <Text style={styles.heroEmptyTitle}>No reminders yet</Text>
          <Text style={styles.heroEmptySub}>Add your first reminder to get started</Text>
          <TouchableOpacity style={styles.heroAddBtn} onPress={() => router.push('/(tabs)/add')}>
            <Text style={styles.heroAddBtnText}>Add reminder</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  if (allDoneToday) {
    return (
      <View style={[styles.heroCardOuter, { backgroundColor: '#FFFFFF', borderHeight: 1, borderColor: colors.border }]}>
        <View style={styles.heroCentered}>
          <Text style={{ fontSize: 52 }}>🎉</Text>
          <Text style={styles.heroDoneTitle}>All done for today!</Text>
          <Text style={styles.heroDoneSub}>{takenToday} of {totalToday} reminder{totalToday > 1 ? 's' : ''} completed</Text>
          <View style={styles.heroDoneRingContainer}>
            {ringSvg}
            {ringOverlay}
          </View>
          <Text style={styles.heroPerfectDay}>Perfect day 🌟</Text>
        </View>
      </View>
    )
  }

  if (nextActionable) {
    const urgency = getUrgencyGroup(nextActionable, now)
    const categoryMeta = getCategoryMeta(nextActionable.category)
    return (
      <View style={[styles.heroCardOuter, { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.border }]}>
        <View style={styles.heroTopRow}>
          <View>
            <Text style={styles.heroUpNext}>UP NEXT</Text>
            <Text style={[styles.heroCountdown, { color: urgency === 'overdue' ? colors.destructive : urgency === 'imminent' ? colors.warning : colors.primary }]}>
              {formatCountdown(nextActionable.scheduled_time, now)}
            </Text>
          </View>
          <View style={styles.heroRingContainer}>
            {ringSvg}
            {ringOverlay}
          </View>
        </View>

        <View style={styles.heroCenterBlock}>
          <View style={[styles.heroCategoryCircle, { backgroundColor: categoryMeta.bgColor }]}>
            <Text style={styles.heroCategoryEmoji}>{categoryMeta.emoji}</Text>
          </View>
          <Text style={styles.heroReminderName} numberOfLines={2}>{nextActionable.name}</Text>
          <Text style={styles.heroReminderSub}>
            {nextActionable.repeat_type} · {nextActionable.language}
          </Text>
        </View>

        <TouchableOpacity style={styles.heroDoneBtn} onPress={() => onMarkDone(nextActionable)}>
          <CheckIcon size={18} color="white" />
          <Text style={styles.heroDoneBtnText}>Mark as done</Text>
        </TouchableOpacity>
      </View>
    )
  }

  return null
}

const SettingsRow = ({ icon, label, value, onPress, isDestructive, showArrow, isLast }: { icon: JSX.Element; label: string; value?: string; onPress: () => void; isDestructive?: boolean; showArrow?: boolean; isLast?: boolean }) => (
  <TouchableOpacity onPress={onPress} style={{ paddingHorizontal: 16, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', borderBottomWidth: isLast ? 0 : 0.5, borderBottomColor: colors.border }}>
    <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: isDestructive ? colors.destructiveLight || '#FEE2E2' : colors.muted, justifyContent: 'center', alignItems: 'center' }}>
      {icon}
    </View>
    <Text style={{ marginLeft: 12, flex: 1, fontFamily: fonts.sansMedium, fontSize: 14, color: isDestructive ? colors.destructive : colors.foreground }}>
      {label}
    </Text>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {value !== undefined && <Text style={{ fontFamily: fonts.sans, fontSize: 12, color: colors.mutedForeground }}>{value}</Text>}
      {showArrow && <Text style={{ fontSize: 20, color: colors.faint }}>›</Text>}
    </View>
  </TouchableOpacity>
)

type ProfileDrawerProps = {
  visible: boolean
  onClose: () => void
  userName: string
  avatarColor: { bg: string; border: string; text: string; initial: string }
  allReminders: Reminder[]
  onNavigateToStats: () => void
  onNameUpdate: (name: string) => void
}

function ProfileDrawer({
  visible,
  onClose,
  userName,
  avatarColor,
  allReminders,
  onNavigateToStats,
  onNameUpdate
}: ProfileDrawerProps) {
  const slideAnim = useRef(new Animated.Value(800)).current
  const backdropAnim = useRef(new Animated.Value(0)).current
  const [activeTab, setActiveTab] = useState<'overview' | 'schedule' | 'settings'>('overview')
  const [isEditingName, setIsEditingName] = useState(false)
  const [editNameValue, setEditNameValue] = useState(userName)
  const [defaultLanguage, setDefaultLanguage] = useState('English')
  const [showLanguagePicker, setShowLanguagePicker] = useState(false)
  const [selectedReminderType, setSelectedReminderType] = useState<'Daily' | 'Weekly' | 'Monthly' | null>(null)
  const [barData, setBarData] = useState<{ day: string; pct: number }[]>([])
  const [streakCount, setStreakCount] = useState(0)
  const [totalTakenAllTime, setTotalTakenAllTime] = useState(0)

  const barHeights = useRef(Array(7).fill(0).map(() => new Animated.Value(0))).current

  useEffect(() => {
    if (visible) {
      AsyncStorage.getItem('auralert_language').then(lang => {
        if (lang) setDefaultLanguage(lang)
      })
      setEditNameValue(userName)
      
      const now = new Date()
      const newBarData: { day: string; pct: number }[] = []
      for (let i = 6; i >= 0; i--) {
        const d = new Date()
        d.setDate(now.getDate() - i)
        const dayStr = ['Su','Mo','Tu','We','Th','Fr','Sa'][d.getDay()]
        const onDay = allReminders.filter(r => new Date(r.scheduled_time).toDateString() === d.toDateString())
        const taken = onDay.filter(r => r.is_completed).length
        const pct = onDay.length > 0 ? Math.round((taken / onDay.length) * 100) : 0
        newBarData.push({ day: dayStr, pct })
      }
      setBarData(newBarData)

      let currentStreak = 0
      for (let i = 0; i < 30; i++) {
        const d = new Date()
        d.setDate(now.getDate() - i)
        const onDay = allReminders.filter(r => new Date(r.scheduled_time).toDateString() === d.toDateString())
        if (onDay.length > 0 && onDay.every(r => r.is_completed)) {
          currentStreak++
        } else if (onDay.length > 0 && !onDay.every(r => r.is_completed)) {
          break
        }
      }
      setStreakCount(currentStreak)
      setTotalTakenAllTime(allReminders.filter(r => r.is_completed).length)

      Animated.parallel([
        Animated.spring(slideAnim, { toValue: 0, tension: 65, friction: 11, useNativeDriver: true }),
        Animated.timing(backdropAnim, { toValue: 1, duration: 250, useNativeDriver: true })
      ]).start()

      barHeights.forEach(anim => anim.setValue(0))
      Animated.stagger(80, newBarData.map((data, i) => 
        Animated.timing(barHeights[i], {
          toValue: Math.max(4, Math.round((data.pct / 100) * 60)),
          duration: 600,
          useNativeDriver: false
        })
      )).start()

    } else {
      Animated.parallel([
        Animated.timing(slideAnim, { toValue: 800, duration: 220, useNativeDriver: true }),
        Animated.timing(backdropAnim, { toValue: 0, duration: 200, useNativeDriver: true })
      ]).start()
    }
  }, [visible])

  function getNextOccurrences(reminder: Reminder, count = 5): Date[] {
    const dates: Date[] = []
    let curr = new Date(reminder.scheduled_time)
    const now = new Date()
    const repeatType = reminder.repeat_type.toLowerCase()
    while (curr < now) {
      if (repeatType === 'daily') curr.setDate(curr.getDate() + 1)
      else if (repeatType === 'weekly') curr.setDate(curr.getDate() + 7)
      else if (repeatType === 'monthly') curr.setMonth(curr.getMonth() + 1)
      else break
    }
    if (repeatType === 'once') {
      if (curr > now) dates.push(curr)
      return dates
    }
    for (let i = 0; i < count; i++) {
      dates.push(new Date(curr))
      if (repeatType === 'daily') curr.setDate(curr.getDate() + 1)
      else if (repeatType === 'weekly') curr.setDate(curr.getDate() + 7)
      else if (repeatType === 'monthly') curr.setMonth(curr.getMonth() + 1)
      else break
    }
    return dates
  }

  const scheduleMap: Record<string, { name: string; time: string; category: string; language: string; dateObj: Date }[]> = {}
  allReminders.forEach(r => {
    const nextOccurrences = getNextOccurrences(r, 7)
    nextOccurrences.forEach(date => {
      const key = date.toDateString()
      if (!scheduleMap[key]) scheduleMap[key] = []
      scheduleMap[key].push({
        name: r.name,
        time: formatTime(date.toISOString()),
        category: r.category,
        language: r.language,
        dateObj: date
      })
    })
  })

  const sortedScheduleKeys = Object.keys(scheduleMap)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())
    .slice(0, 10)

  const dailyCount = allReminders.filter(r => r.repeat_type.toLowerCase() === 'daily').length
  const weeklyCount = allReminders.filter(r => r.repeat_type.toLowerCase() === 'weekly').length
  const monthlyCount = allReminders.filter(r => r.repeat_type.toLowerCase() === 'monthly').length

  const languages = [
    { name: 'English',   flag: '🇬🇧', native: 'English'  },
    { name: 'Malayalam', flag: '🇮🇳', native: 'മലയാളം' },
    { name: 'Hindi',     flag: '🇮🇳', native: 'हिन्दी'   },
    { name: 'Tamil',     flag: '🇮🇳', native: 'தமிழ்'   },
    { name: 'Telugu',    flag: '🇮🇳', native: 'తెలుగు'  },
    { name: 'Kannada',   flag: '🇮🇳', native: 'ಕನ್ನಡ'   },
  ]

  return (
    <Modal visible={visible} transparent={true} animationType="none" statusBarTranslucent={true} onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
        <Animated.View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000000', opacity: backdropAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 0.45] }) }} />
        <TouchableWithoutFeedback onPress={onClose}>
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
        </TouchableWithoutFeedback>

        <Animated.View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '92%', backgroundColor: colors.background, borderTopLeftRadius: 28, borderTopRightRadius: 28, transform: [{ translateY: slideAnim }], overflow: 'hidden' }}>
          <KeyboardAvoidingView flex={1} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <View style={{ height: 200, position: 'relative' }}>
              <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' }}>
                <View style={{ position: 'absolute', width: 280, height: 280, borderRadius: 140, backgroundColor: avatarColor.text + '0D', top: -80, right: -60 }} />
                <View style={{ position: 'absolute', width: 180, height: 180, borderRadius: 90, backgroundColor: avatarColor.text + '0A', top: 60, left: -40 }} />
              </View>

              <View style={{ marginTop: 12, alignItems: 'center' }}>
                <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border }} />
              </View>

              <TouchableOpacity style={{ position: 'absolute', top: 16, right: 16, width: 36, height: 36, borderRadius: 18, backgroundColor: colors.muted, justifyContent: 'center', alignItems: 'center' }} onPress={onClose}>
                <Text style={{ fontSize: 20, color: colors.mutedForeground, textAlign: 'center' }}>×</Text>
              </TouchableOpacity>

              <View style={{ paddingTop: 32, alignItems: 'center' }}>
                <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: avatarColor.bg, borderWidth: 2.5, borderColor: avatarColor.border, justifyContent: 'center', alignItems: 'center' }}>
                  <Text style={{ fontFamily: fonts.serifBold, fontSize: 36, color: avatarColor.text }}>{avatarColor.initial}</Text>
                </View>

                <View style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {isEditingName ? (
                    <>
                      <TextInput
                        style={{ width: 200, height: 38, borderRadius: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, textAlign: 'center', fontFamily: fonts.sansMedium, fontSize: 18, color: colors.foreground, paddingHorizontal: 12 }}
                        value={editNameValue}
                        onChangeText={setEditNameValue}
                        autoFocus
                      />
                      <TouchableOpacity style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' }} onPress={() => {
                        const newName = editNameValue.trim()
                        AsyncStorage.setItem('auralert_name', newName)
                        onNameUpdate(newName)
                        setIsEditingName(false)
                      }}>
                        <CheckIcon size={14} color="white" />
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      <Text style={{ fontFamily: fonts.serif, fontSize: 22, color: colors.foreground }}>{userName}</Text>
                      <TouchableOpacity style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.muted, justifyContent: 'center', alignItems: 'center' }} onPress={() => setIsEditingName(true)}>
                        <Text style={{ fontSize: 13, color: colors.mutedForeground }}>✎</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>

                <View style={{ marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontFamily: fonts.sans, fontSize: 13, color: colors.mutedForeground }}>{defaultLanguage}</Text>
                  <View style={{ width: 3, height: 3, borderRadius: 1.5, backgroundColor: colors.faint }} />
                  <Text style={{ fontFamily: fonts.sans, fontSize: 13, color: colors.mutedForeground }}>{allReminders.length} reminders</Text>
                </View>
              </View>
            </View>

            <View style={{ flexDirection: 'row', backgroundColor: colors.card, borderTopWidth: 0.5, borderBottomWidth: 0.5, borderColor: colors.border, paddingHorizontal: 20 }}>
              {(['overview', 'schedule', 'settings'] as const).map(tab => {
                const isActive = activeTab === tab;
                const tabColor = isActive ? colors.primary : colors.mutedForeground;
                return (
                  <TouchableOpacity key={tab} style={{ flex: 1, paddingVertical: 12, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6, borderBottomWidth: isActive ? 2 : 0, borderBottomColor: colors.primary }} onPress={() => setActiveTab(tab)}>
                    {tab === 'overview' ? <StatsIcon size={16} color={tabColor} /> : tab === 'schedule' ? <CalendarIcon size={16} color={tabColor} /> : <GearIcon size={16} color={tabColor} />}
                    <Text style={{ fontFamily: fonts.sansMedium, fontSize: 13, color: tabColor }}>
                      {tab.charAt(0).toUpperCase() + tab.slice(1)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 40 }}>
              {activeTab === 'overview' && (
                <>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {[
                      { num: allReminders.length, label: 'Total', color: colors.primary },
                      { num: streakCount + '🔥', label: 'Day streak', color: colors.foreground },
                      { num: totalTakenAllTime, label: 'Completed', color: colors.success }
                    ].map((stat, i) => (
                      <View key={i} style={{ flex: 1, backgroundColor: colors.card, borderRadius: 16, padding: 14, borderWidth: 0.5, borderColor: colors.border, alignItems: 'center' }}>
                        {i === 0 && <Text style={{ position: 'absolute', top: 6, fontSize: 10 }}>↻</Text>}
                        <Text style={{ fontFamily: fonts.serifBold, fontSize: 28, color: stat.color }}>{stat.num}</Text>
                        <Text style={{ fontFamily: fonts.sans, fontSize: 11, color: colors.mutedForeground }}>{stat.label}</Text>
                      </View>
                    ))}
                  </View>

                  <View style={{ backgroundColor: colors.card, borderRadius: 16, padding: 16, borderWidth: 0.5, borderColor: colors.border, marginTop: 16 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontFamily: fonts.sansMedium, fontSize: 14, color: colors.foreground }}>Last 7 days</Text>
                      <TouchableOpacity onPress={onNavigateToStats}>
                        <Text style={{ fontFamily: fonts.sansMedium, fontSize: 12, color: colors.primary }}>See full stats →</Text>
                      </TouchableOpacity>
                    </View>
                    <View style={{ marginTop: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', height: 88 }}>
                      {barData.map((data, i) => (
                        <View key={i} style={{ alignItems: 'center', width: 40 }}>
                          <View style={{ height: 60, width: 20, borderRadius: 10, backgroundColor: colors.muted, overflow: 'hidden', justifyContent: 'flex-end' }}>
                            <Animated.View style={{ width: 20, borderRadius: 10, height: barHeights[i], backgroundColor: data.pct >= 80 ? colors.primary : data.pct >= 50 ? colors.warning : colors.destructive }} />
                          </View>
                          <Text style={{ fontFamily: i === 6 ? fonts.sansMedium : fonts.sans, fontSize: 10, color: i === 6 ? colors.primary : colors.faint, marginTop: 6 }}>{data.day}</Text>
                        </View>
                      ))}
                    </View>
                  </View>

                  <View style={{ backgroundColor: colors.card, borderRadius: 16, padding: 16, borderWidth: 0.5, borderColor: colors.border, marginTop: 12 }}>
                    <Text style={{ fontFamily: fonts.sansMedium, fontSize: 14, color: colors.foreground, marginBottom: 14 }}>Reminder types</Text>
                    {[
                      { bg: '#D1FAE5', emoji: '↻', color: colors.primary, label: 'Daily' as const, count: dailyCount },
                      { bg: '#E0F2FE', emoji: '📅', color: '#0EA5E9', label: 'Weekly' as const, count: weeklyCount },
                      { bg: '#FEF3C7', emoji: '🗓', color: colors.warning, label: 'Monthly' as const, count: monthlyCount }
                    ].map((type, i) => (
                      <TouchableOpacity key={i} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: i === 2 ? 0 : 0.5, borderColor: colors.border }} onPress={() => setSelectedReminderType(type.label)}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: type.bg, justifyContent: 'center', alignItems: 'center' }}>
                            <Text style={{ color: type.color, fontSize: 14 }}>{type.emoji}</Text>
                          </View>
                          <Text style={{ fontFamily: fonts.sansMedium, fontSize: 14, color: colors.foreground, marginLeft: 10 }}>{type.label}</Text>
                        </View>
                        <View style={{ backgroundColor: colors.secondary, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <Text style={{ fontFamily: fonts.sansMedium, fontSize: 12, color: colors.secondaryForeground }}>{type.count} reminder{type.count !== 1 ? 's' : ''}</Text>
                          <Text style={{ fontSize: 14, color: colors.faint }}>›</Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}

              {activeTab === 'schedule' && (
                <>
                  <Text style={{ fontFamily: fonts.serif, fontSize: 20, color: colors.foreground, marginBottom: 16 }}>Upcoming reminders</Text>
                  <Text style={{ fontFamily: fonts.sans, fontSize: 13, color: colors.mutedForeground, marginTop: 4, marginBottom: 16 }}>Based on your recurring schedule</Text>
                  
                  {sortedScheduleKeys.length === 0 ? (
                    <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                      <Text style={{ fontSize: 40 }}>📅</Text>
                      <Text style={{ fontFamily: fonts.serif, fontSize: 18, color: colors.foreground, marginTop: 12 }}>No upcoming reminders</Text>
                      <Text style={{ fontFamily: fonts.sans, fontSize: 13, color: colors.mutedForeground, marginTop: 6, textAlign: 'center' }}>Your recurring reminders will appear here.</Text>
                    </View>
                  ) : (
                    sortedScheduleKeys.map((key, i) => {
                      const entries = scheduleMap[key]
                      const dayStr = entries[0].dateObj.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' })
                      const fullDateStr = entries[0].dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
                      return (
                        <View key={key} style={{ marginBottom: 8, marginTop: i === 0 ? 0 : 16 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                            <View style={{ backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 }}>
                              <Text style={{ fontFamily: fonts.sansBold, fontSize: 12, color: 'white' }}>{dayStr}</Text>
                            </View>
                            <Text style={{ fontFamily: fonts.sansMedium, fontSize: 13, color: colors.foreground }}>{fullDateStr}</Text>
                            <View style={{ backgroundColor: colors.secondary, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 }}>
                              <Text style={{ fontFamily: fonts.sans, fontSize: 11, color: colors.secondaryForeground }}>{entries.length} reminders</Text>
                            </View>
                          </View>
                          
                          {entries.map((entry, j) => {
                            const catMeta = getCategoryMeta(entry.category)
                            return (
                              <View key={j} style={{ backgroundColor: colors.card, borderRadius: 12, padding: 12, marginBottom: 6, borderWidth: 0.5, borderColor: colors.border, flexDirection: 'row', alignItems: 'center' }}>
                                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: catMeta.bgColor, justifyContent: 'center', alignItems: 'center' }}>
                                  <Text style={{ fontSize: 18 }}>{catMeta.emoji}</Text>
                                </View>
                                <View style={{ flex: 1, marginLeft: 10 }}>
                                  <Text style={{ fontFamily: fonts.sansMedium, fontSize: 14, color: colors.foreground }}>{entry.name}</Text>
                                  <Text style={{ fontFamily: fonts.sans, fontSize: 12, color: colors.mutedForeground, marginTop: 2 }}>{entry.time}</Text>
                                </View>
                                <View style={{ backgroundColor: colors.secondary, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 3 }}>
                                  <Text style={{ fontFamily: fonts.sansMedium, fontSize: 10, color: colors.secondaryForeground }}>{entry.language.slice(0, 2).toUpperCase()}</Text>
                                </View>
                              </View>
                            )
                          })}
                        </View>
                      )
                    })
                  )}
                </>
              )}

              {activeTab === 'settings' && (
                <>
                  <Text style={{ fontFamily: fonts.sans, fontSize: 10, color: colors.faint, letterSpacing: 1.2, marginBottom: 8 }}>PROFILE</Text>
                  <View style={{ backgroundColor: colors.card, borderRadius: 16, borderWidth: 0.5, borderColor: colors.border, overflow: 'hidden' }}>
                    <SettingsRow icon={<UserIcon size={16} color={colors.foreground} />} label="Display name" value={userName} showArrow onPress={() => { setIsEditingName(true); setActiveTab('overview'); }} />
                    <SettingsRow icon={<GlobeIcon size={16} color={colors.foreground} />} label="Voice language" value={languages.find(l => l.name === defaultLanguage)?.flag + ' ' + defaultLanguage} showArrow isLast onPress={() => setShowLanguagePicker(true)} />
                  </View>

                  <Text style={{ fontFamily: fonts.sans, fontSize: 10, color: colors.faint, letterSpacing: 1.2, marginTop: 20, marginBottom: 8 }}>APP</Text>
                  <View style={{ backgroundColor: colors.card, borderRadius: 16, borderWidth: 0.5, borderColor: colors.border, overflow: 'hidden' }}>
                    <SettingsRow icon={<StatsIcon size={16} color={colors.foreground} />} label="View full statistics" showArrow onPress={onNavigateToStats} />
                    <SettingsRow icon={<InfoIcon size={16} color={colors.foreground} />} label="About Auralert" value="v1.0.0" showArrow isLast onPress={() => {}} />
                  </View>

                  <Text style={{ fontFamily: fonts.sans, fontSize: 10, color: colors.faint, letterSpacing: 1.2, marginTop: 20, marginBottom: 8 }}>DATA</Text>
                  <View style={{ backgroundColor: colors.card, borderRadius: 16, borderWidth: 0.5, borderColor: colors.border, overflow: 'hidden' }}>
                    <SettingsRow icon={<TrashIcon size={16} color={colors.destructive} />} label="Clear all reminders" isDestructive isLast onPress={() => {
                      Alert.alert('Clear all reminders', 'Are you sure you want to delete all your reminders? This cannot be undone.', [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Delete', style: 'destructive', onPress: async () => {
                          await supabase.from('reminders').delete().neq('id', '')
                          onClose()
                        }}
                      ])
                    }} />
                  </View>

                  <View style={{ marginTop: 28, marginBottom: 8, alignItems: 'center' }}>
                    <Text style={{ fontSize: 28 }}>🔔</Text>
                    <Text style={{ fontFamily: fonts.serif, fontSize: 16, color: colors.foreground, marginTop: 8 }}>Auralert</Text>
                    <Text style={{ fontFamily: fonts.sans, fontSize: 12, color: colors.mutedForeground, marginTop: 4 }}>Made with ❤️ for better health</Text>
                    <Text style={{ fontFamily: fonts.sans, fontSize: 10, color: colors.faint, marginTop: 2 }}>v1.0.0</Text>
                  </View>
                </>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </Animated.View>

        <Modal visible={showLanguagePicker} transparent animationType="slide" onRequestClose={() => setShowLanguagePicker(false)}>
          <TouchableWithoutFeedback onPress={() => setShowLanguagePicker(false)}>
            <View style={{ flex: 1 }} />
          </TouchableWithoutFeedback>
          <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: 40 }}>
            <View style={{ alignItems: 'center' }}>
              <View style={{ width: 40, height: 4, backgroundColor: colors.border, marginTop: 12, marginBottom: 16, borderRadius: 2 }} />
            </View>
            <Text style={{ fontFamily: fonts.serif, fontSize: 20, color: colors.foreground, paddingHorizontal: 20, marginBottom: 16 }}>Voice language</Text>
            {languages.map((lang, i) => {
              const selected = lang.name === defaultLanguage
              return (
                <TouchableOpacity key={i} style={{ paddingHorizontal: 20, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', backgroundColor: selected ? colors.primaryLight + '40' : 'transparent' }} onPress={() => {
                  setDefaultLanguage(lang.name)
                  AsyncStorage.setItem('auralert_language', lang.name)
                  setShowLanguagePicker(false)
                }}>
                  <Text style={{ fontSize: 22 }}>{lang.flag}</Text>
                  <Text style={{ fontFamily: fonts.sansMedium, fontSize: 15, color: colors.foreground, flex: 1, marginLeft: 12 }}>{lang.name}</Text>
                  <Text style={{ fontFamily: fonts.sans, fontSize: 13, color: colors.mutedForeground, marginRight: 12 }}>{lang.native}</Text>
                  {selected && <CheckIcon size={16} color={colors.primary} />}
                </TouchableOpacity>
              )
            })}
          </View>
        </Modal>

        <Modal visible={selectedReminderType !== null} transparent animationType="slide" onRequestClose={() => setSelectedReminderType(null)}>
          <TouchableWithoutFeedback onPress={() => setSelectedReminderType(null)}>
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.3)' }} />
          </TouchableWithoutFeedback>
          <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: colors.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingBottom: 40, maxHeight: '75%', minHeight: '30%', borderTopWidth: 1, borderColor: colors.border }}>
            <View style={{ alignItems: 'center' }}>
              <View style={{ width: 40, height: 4, backgroundColor: colors.border, marginTop: 12, marginBottom: 16, borderRadius: 2 }} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, marginBottom: 16 }}>
              <Text style={{ fontFamily: fonts.serif, fontSize: 20, color: colors.foreground }}>
                {selectedReminderType} Reminders
              </Text>
              <TouchableOpacity onPress={() => setSelectedReminderType(null)}>
                <Text style={{ fontFamily: fonts.sansMedium, fontSize: 14, color: colors.primary }}>Done</Text>
              </TouchableOpacity>
            </View>
            
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20 }}>
              {allReminders.filter(r => r.repeat_type.toLowerCase() === selectedReminderType?.toLowerCase()).length === 0 ? (
                <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                  <Text style={{ fontSize: 32 }}>🔔</Text>
                  <Text style={{ fontFamily: fonts.sansMedium, fontSize: 14, color: colors.mutedForeground, marginTop: 8 }}>
                    No {selectedReminderType?.toLowerCase()} reminders set.
                  </Text>
                </View>
              ) : (
                allReminders
                  .filter(r => r.repeat_type.toLowerCase() === selectedReminderType?.toLowerCase())
                  .map((reminder, idx) => {
                    const categoryMeta = getCategoryMeta(reminder.category)
                    const count = allReminders.filter(r => r.repeat_type.toLowerCase() === selectedReminderType?.toLowerCase()).length
                    return (
                      <View key={reminder.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderBottomWidth: idx === count - 1 ? 0 : 0.5, borderColor: colors.border }}>
                        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: categoryMeta.bgColor, justifyContent: 'center', alignItems: 'center' }}>
                          <Text style={{ fontSize: 16 }}>{categoryMeta.emoji}</Text>
                        </View>
                        <View style={{ marginLeft: 12, flex: 1 }}>
                          <Text style={{ fontFamily: fonts.sansBold, fontSize: 14, color: colors.foreground }}>
                            {reminder.name}
                          </Text>
                          <Text style={{ fontFamily: fonts.sans, fontSize: 12, color: colors.mutedForeground }}>
                            {formatTime(reminder.scheduled_time)} · {reminder.language}
                          </Text>
                        </View>
                        {reminder.is_completed ? (
                          <View style={{ backgroundColor: colors.successLight, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 }}>
                            <Text style={{ fontFamily: fonts.sansMedium, fontSize: 10, color: colors.success }}>Completed</Text>
                          </View>
                        ) : (
                          <View style={{ backgroundColor: colors.muted, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 }}>
                            <Text style={{ fontFamily: fonts.sansMedium, fontSize: 10, color: colors.mutedForeground }}>Active</Text>
                          </View>
                        )}
                      </View>
                    )
                  })
              )}
            </ScrollView>
          </View>
        </Modal>
      </View>
    </Modal>
  )
}

export default function Home() {
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(true)
  const [userName, setUserName] = useState('there')
  const [showProfile, setShowProfile] = useState(false)
  const [allReminders, setAllReminders] = useState<Reminder[]>([])
  const [grouped, setGrouped] = useState<GroupedReminders>({
    overdue: [], imminent: [], today: [], upcoming: [], done: []
  })
  const [now, setNow] = useState(new Date())
  const [speakingId, setSpeakingId] = useState<string | null>(null)

  const fadeAnim = useRef(new Animated.Value(0)).current
  const heroScaleAnim = useRef(new Animated.Value(0.96)).current
  const ringAnim = useRef(new Animated.Value(0)).current
  const [displayRingPct, setDisplayRingPct] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000)
    return () => clearInterval(timer)
  }, [])

  useFocusEffect(useCallback(() => {
    loadData()
    return () => {
      ringAnim.removeAllListeners()
    }
  }, []))

  async function loadData() {
    setIsLoading(true)

    const name = await AsyncStorage.getItem('auralert_name')
    if (name) setUserName(name)

    const startOfToday = new Date()
    startOfToday.setHours(0, 0, 0, 0)
    const endRange = new Date(startOfToday)
    endRange.setDate(endRange.getDate() + 7)

    const { data, error } = await supabase
      .from('reminders')
      .select('*')
      .gte('scheduled_time', startOfToday.toISOString())
      .lte('scheduled_time', endRange.toISOString())
      .order('scheduled_time', { ascending: true })

    if (error) {
      setIsLoading(false)
      return
    }

    const reminders: Reminder[] = data ?? []
    setAllReminders(reminders)

    const currentNow = new Date()
    const newGrouped: GroupedReminders = {
      overdue: [], imminent: [], today: [], upcoming: [], done: []
    }
    reminders.forEach(r => {
      newGrouped[getUrgencyGroup(r, currentNow)].push(r)
    })
    setGrouped(newGrouped)

    const todayReminders = reminders.filter(r =>
      new Date(r.scheduled_time).toDateString() === currentNow.toDateString()
    )
    const todayTotal = todayReminders.length
    const todayTaken = todayReminders.filter(r => r.is_completed).length
    const todayPct = todayTotal > 0 ? Math.round((todayTaken / todayTotal) * 100) : 0

    setIsLoading(false)

    ringAnim.setValue(0)
    fadeAnim.setValue(0)
    heroScaleAnim.setValue(0.96)

    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1, duration: 500, useNativeDriver: true
      }),
      Animated.spring(heroScaleAnim, {
        toValue: 1, tension: 60, friction: 10, useNativeDriver: true
      }),
      Animated.timing(ringAnim, {
        toValue: todayPct, duration: 1000, useNativeDriver: false
      }),
    ]).start()

    ringAnim.removeAllListeners()
    ringAnim.addListener(({ value }) => setDisplayRingPct(Math.round(value)))
  }

  async function handleMarkDone(reminder: Reminder) {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)

    await supabase
      .from('reminders')
      .update({ is_completed: true, completed_at: new Date().toISOString() })
      .eq('id', reminder.id)

    if (reminder.notification_id) {
      await cancelReminder(reminder.notification_id)
    }

    loadData()
  }

  async function handleDelete(reminder: Reminder) {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    Alert.alert(
      'Delete reminder',
      `Delete "${reminder.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive',
          onPress: async () => {
            if (reminder.notification_id) {
              await cancelReminder(reminder.notification_id)
            }
            await supabase.from('reminders').delete().eq('id', reminder.id)
            loadData()
          }
        }
      ]
    )
  }

  async function handleSpeak(reminder: Reminder) {
    if (speakingId === reminder.id) return
    setSpeakingId(reminder.id)
    try {
      await speakReminder(reminder.name, reminder.language)
    } finally {
      setSpeakingId(null)
    }
  }

  const timeContext = getTimeContext(now.getHours())
  const appBgColor = colors.background || '#F0F8FF'
  const avatarColor = getAvatarColor(userName)

  if (isLoading) {
    return (
      <SafeAreaView style={[styles.loadingContainer, { backgroundColor: appBgColor }]}>
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={styles.loadingText}>Loading...</Text>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: appBgColor }]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.greetingText}>{timeContext.greeting},</Text>
          <Text style={styles.userNameText}>{userName}</Text>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity style={[styles.headerBtn, { backgroundColor: colors.secondary }]} onPress={() => router.push('/(tabs)/stats')}>
            <StatsIcon size={20} color={colors.foreground} />
          </TouchableOpacity>
          <TouchableOpacity style={[styles.headerBtn, { backgroundColor: avatarColor.bg, borderWidth: 1.5, borderColor: avatarColor.border }]} onPress={() => setShowProfile(true)}>
            <Text style={{ fontFamily: fonts.sansBold, fontSize: 16, color: avatarColor.text, textAlign: 'center' }}>{avatarColor.initial}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView 
        style={styles.scrollView} 
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        <Animated.View style={{ opacity: fadeAnim, transform: [{ scale: heroScaleAnim }] }}>
          <HeroCard
            grouped={grouped}
            now={now}
            onMarkDone={handleMarkDone}
            timeContext={timeContext}
            heroScaleAnim={heroScaleAnim}
            displayRingPct={displayRingPct}
            ringAnim={ringAnim}
          />

          {(grouped.overdue.length + grouped.imminent.length > 0) && (
            <>
              <SectionHeader icon={<AlertTriangleIcon size={16} color={colors.warning} />} label="Needs attention" count={grouped.overdue.length + grouped.imminent.length} />
              {[...grouped.overdue, ...grouped.imminent].map(r => (
                <ReminderCard
                  key={r.id}
                  reminder={r}
                  now={now}
                  urgency={getUrgencyGroup(r, now)}
                  onMarkDone={handleMarkDone}
                  onDelete={handleDelete}
                  onSpeak={handleSpeak}
                  isSpeaking={speakingId === r.id}
                />
              ))}
            </>
          )}

          {(grouped.today.length > 0) && (
            <>
              <SectionHeader icon="📋" label="Later today" count={grouped.today.length} />
              {grouped.today.map(r => (
                <ReminderCard
                  key={r.id}
                  reminder={r}
                  now={now}
                  urgency="today"
                  onMarkDone={handleMarkDone}
                  onDelete={handleDelete}
                  onSpeak={handleSpeak}
                  isSpeaking={speakingId === r.id}
                />
              ))}
            </>
          )}

          {(grouped.upcoming.length > 0) && (
            <>
              <SectionHeader icon="📅" label="Upcoming" count={grouped.upcoming.length} />
              {grouped.upcoming.slice(0, 3).map(r => (
                <ReminderCard
                  key={r.id}
                  reminder={r}
                  now={now}
                  urgency="upcoming"
                  onMarkDone={handleMarkDone}
                  onDelete={handleDelete}
                  onSpeak={handleSpeak}
                  isSpeaking={speakingId === r.id}
                />
              ))}
              {grouped.upcoming.length > 3 && (
                <Pressable onPress={() => {}} style={styles.seeAllBtn}>
                  <Text style={styles.seeAllText}>See all {grouped.upcoming.length} upcoming →</Text>
                </Pressable>
              )}
            </>
          )}

          {(grouped.done.length > 0) && (
            <>
              <SectionHeader icon={<CheckCircleIcon size={16} color={colors.success} />} label="Completed today" count={grouped.done.length} />
              {grouped.done.map(r => (
                <ReminderCard
                  key={r.id}
                  reminder={r}
                  now={now}
                  urgency="done"
                  onMarkDone={handleMarkDone}
                  onDelete={handleDelete}
                  onSpeak={handleSpeak}
                  isSpeaking={speakingId === r.id}
                />
              ))}
            </>
          )}

          {(allReminders.length === 0 && !isLoading) && (
            <View style={styles.emptyStateContainer}>
              <Text style={{ fontSize: 56 }}>🔔</Text>
              <Text style={styles.emptyStateTitle}>No reminders yet</Text>
              <Text style={styles.emptyStateSub}>
                Set up your first reminder and Auralert will speak it aloud for you.
              </Text>
              <TouchableOpacity style={styles.emptyStateBtn} onPress={() => router.push('/(tabs)/add')}>
                <Text style={styles.emptyStateBtnText}>+ Add reminder</Text>
              </TouchableOpacity>
            </View>
          )}
        </Animated.View>
      </ScrollView>
      <ProfileDrawer
        visible={showProfile}
        onClose={() => setShowProfile(false)}
        userName={userName}
        avatarColor={avatarColor}
        allReminders={allReminders}
        onNavigateToStats={() => {
          setShowProfile(false)
          router.push('/(tabs)/stats')
        }}
        onNameUpdate={(newName) => {
          setUserName(newName)
          setShowProfile(false)
        }}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  sectionHeaderContainer: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, marginTop: 20 },
  sectionHeaderIconText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.mutedForeground, textTransform: 'uppercase', letterSpacing: 0.8, flex: 1, marginLeft: 6 },
  sectionBadge: { backgroundColor: colors.secondary, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99 },
  sectionBadgeText: { fontFamily: fonts.sansMedium, fontSize: 11, color: colors.secondaryForeground },

  reminderCardContainer: { position: 'relative', marginBottom: 10 },
  cardBackground: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 10, borderRadius: 14, justifyContent: 'center' },
  cardBackgroundDone: { backgroundColor: colors.success, alignItems: 'flex-start', paddingLeft: 20 },
  cardBackgroundDelete: { backgroundColor: colors.destructive, alignItems: 'flex-end', paddingRight: 20 },
  cardBackgroundText: { fontFamily: fonts.sansBold, fontSize: 14, color: 'white' },
  
  reminderCardInner: { flexDirection: 'row', borderRadius: 14, borderWidth: 1, padding: 14, backgroundColor: 'white', marginBottom: 10 },
  categoryCircle: { width: 48, height: 48, borderRadius: 24, justifyContent: 'center', alignItems: 'center' },
  categoryEmoji: { fontSize: 22 },
  reminderInfo: { flex: 1, marginLeft: 12 },
  urgencyPill: { borderWidth: 1, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 99, alignSelf: 'flex-start', marginBottom: 4 },
  urgencyPillText: { fontFamily: fonts.sans, fontSize: 10 },
  reminderName: { fontFamily: fonts.sansMedium, fontSize: 15, color: colors.foreground },
  reminderNameCompleted: { textDecorationLine: 'line-through', color: colors.mutedForeground },
  reminderBottomRow: { marginTop: 4, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  reminderTimeText: { fontFamily: fonts.sans, fontSize: 12, color: colors.mutedForeground },
  dotSeparator: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: colors.faint },
  countdownText: { fontFamily: fonts.sans, fontSize: 12 },
  languageBadge: { backgroundColor: colors.secondary, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 99 },
  languageBadgeText: { fontFamily: fonts.sans, fontSize: 10, color: colors.secondaryForeground },
  
  actionsColumn: { alignItems: 'center', gap: 8 },
  speakerBtn: { width: 36, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  speakerBtnActive: { backgroundColor: colors.primaryLight, borderWidth: 1.5, borderColor: colors.primary },
  speakerBtnInactive: { backgroundColor: colors.muted },
  speakerBtnEmoji: { fontSize: 14 },
  checkmarkBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' },
  checkmarkBtnText: { fontFamily: fonts.sansBold, fontSize: 16, color: 'white', textAlign: 'center' },

  heroCardOuter: { borderRadius: 20, padding: 20, overflow: 'hidden' },
  heroCentered: { paddingVertical: 12, alignItems: 'center' },
  heroEmptyTitle: { fontFamily: fonts.serif, fontSize: 20, color: colors.foreground, marginTop: 12 },
  heroEmptySub: { fontFamily: fonts.sans, fontSize: 14, color: colors.mutedForeground, marginTop: 6, textAlign: 'center' },
  heroAddBtn: { marginTop: 16, height: 46, paddingHorizontal: 24, borderRadius: 12, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' },
  heroAddBtnText: { fontFamily: fonts.sansMedium, fontSize: 14, color: 'white' },
  
  heroDoneTitle: { fontFamily: fonts.serifBold, fontSize: 22, color: colors.foreground, marginTop: 12 },
  heroDoneSub: { fontFamily: fonts.sans, fontSize: 14, color: colors.mutedForeground, marginTop: 6 },
  heroDoneRingContainer: { marginTop: 16, justifyContent: 'center', alignItems: 'center' },
  heroPerfectDay: { fontFamily: fonts.sans, fontSize: 12, color: colors.primary, marginTop: 8 },
  
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  heroUpNext: { fontFamily: fonts.sans, fontSize: 10, color: colors.mutedForeground, textTransform: 'uppercase', letterSpacing: 1.2 },
  heroCountdown: { fontFamily: fonts.sansBold, fontSize: 14, marginTop: 2 },
  heroRingContainer: { width: 52, height: 52, justifyContent: 'center', alignItems: 'center' },
  heroRingOverlay: { position: 'absolute', width: 52, height: 52, justifyContent: 'center', alignItems: 'center' },
  heroRingText: { fontFamily: fonts.sansBold, fontSize: 10, color: colors.foreground },
  
  heroCenterBlock: { marginTop: 16, alignItems: 'center' },
  heroCategoryCircle: { width: 72, height: 72, borderRadius: 36, justifyContent: 'center', alignItems: 'center' },
  heroCategoryEmoji: { fontSize: 32 },
  heroReminderName: { fontFamily: fonts.sansMedium, fontSize: 22, color: colors.foreground, textAlign: 'center', maxWidth: SCREEN_WIDTH - 80, marginTop: 12 },
  heroReminderSub: { fontFamily: fonts.sans, fontSize: 13, color: colors.mutedForeground, textAlign: 'center', marginTop: 6 },
  
  heroDoneBtn: { marginTop: 20, width: '100%', height: 52, borderRadius: 16, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  heroDoneBtnCheck: { fontFamily: fonts.sansBold, fontSize: 18, color: 'white' },
  heroDoneBtnText: { fontFamily: fonts.sansBold, fontSize: 16, color: 'white' },

  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { fontFamily: fonts.sans, fontSize: 14, color: colors.mutedForeground, marginTop: 12 },
  safeArea: { flex: 1 },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  greetingText: { fontFamily: fonts.sans, fontSize: 13, color: colors.mutedForeground },
  userNameText: { fontFamily: fonts.serif, fontSize: 26, color: colors.foreground },
  headerActions: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  headerBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.secondary, justifyContent: 'center', alignItems: 'center' },
  
  scrollView: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingBottom: TAB_BAR_HEIGHT + 20 },
  
  seeAllBtn: { alignItems: 'center', paddingVertical: 10 },
  seeAllText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.primary },
  
  emptyStateContainer: { marginTop: 60, alignItems: 'center', paddingHorizontal: 32 },
  emptyStateTitle: { fontFamily: fonts.serif, fontSize: 24, color: colors.foreground, marginTop: 16, textAlign: 'center' },
  emptyStateSub: { fontFamily: fonts.sans, fontSize: 15, color: colors.mutedForeground, lineHeight: 22, textAlign: 'center', marginTop: 8 },
  emptyStateBtn: { marginTop: 24, height: 52, borderRadius: 16, backgroundColor: colors.primary, paddingHorizontal: 32, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  emptyStateBtnText: { fontFamily: fonts.sansBold, fontSize: 16, color: 'white' },
})
