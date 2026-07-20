import React, { useState, useRef, useCallback } from 'react'
import {
  Dimensions,
  Animated,
  ScrollView,
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Share,
  StyleSheet
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useFocusEffect, useRouter } from 'expo-router'
import { Svg, Circle } from 'react-native-svg'
import { colors, fonts } from '@/constants/theme'
import { callGemini } from '@/lib/gemini'
import { supabase } from '@/lib/supabase'

const SCREEN_WIDTH = Dimensions.get('window').width

type Reminder = {
  id: string
  name: string
  category: string
  scheduled_time: string
  is_completed: boolean
  completed_at: string | null
  recipient: string
  delivery_mode: 'PHONE' | 'HARDWARE' | 'BOTH'
  audio_url: string | null
  hardware_status: 'pending' | 'playing' | 'clicked' | 'missed'
}

type CategoryStat = {
  name: string
  emoji: string
  bgColor: string
  accentColor: string
  taken: number
  total: number
  pct: number
  last5: ('done' | 'missed' | 'empty')[]
}

type DayStatus = 'full' | 'partial' | 'missed' | 'empty' | 'future'

const RING_RADIUS = 54
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
const RING_STROKE = 10

const CATEGORY_META: Record<string, { emoji: string; bgColor: string; accentColor: string }> = {
  medicine: { emoji: '💊', bgColor: '#D1FAE5', accentColor: '#22C55E' },
  water:    { emoji: '💧', bgColor: '#E0F2FE', accentColor: '#0EA5E9' },
  exercise: { emoji: '🏃', bgColor: '#FEF3C7', accentColor: '#F59E0B' },
  doctor:   { emoji: '🏥', bgColor: '#FEE2E2', accentColor: '#EF4444' },
  custom:   { emoji: '✦',  bgColor: '#F3F4F6', accentColor: '#6B7280' },
}

const TIME_SLOTS = ['Morning', 'Afternoon', 'Evening', 'Night']
const TIME_SLOT_HOURS: Record<string, [number, number]> = {
  Morning:   [5,  12],
  Afternoon: [12, 17],
  Evening:   [17, 21],
  Night:     [21, 29],
}

function getTimeSlot(isoTime: string): string {
  const h = new Date(isoTime).getHours()
  if (h >= 5 && h < 12) return 'Morning'
  if (h >= 12 && h < 17) return 'Afternoon'
  if (h >= 17 && h < 21) return 'Evening'
  return 'Night'
}

function getRingColor(pct: number): string {
  if (pct >= 80) return '#22C55E'
  if (pct >= 50) return '#F59E0B'
  return '#EF4444'
}

function getRingLabel(pct: number): string {
  if (pct >= 80) return 'Great work'
  if (pct >= 50) return 'Keep going'
  return 'Needs focus'
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle)

export default function StatsScreen() {
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(true)
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [takenCount, setTakenCount] = useState(0)
  const [missedCount, setMissedCount] = useState(0)
  const [adherencePct, setAdherencePct] = useState(0)
  const [categoryStats, setCategoryStats] = useState<CategoryStat[]>([])
  const [calendarDays, setCalendarDays] = useState<{ date: Date; status: DayStatus }[]>([])
  const [streakCount, setStreakCount] = useState(0)
  const [trailDays, setTrailDays] = useState<{ day: string; status: 'done' | 'missed' | 'empty' }[]>([])
  const [heatmapData, setHeatmapData] = useState<Record<string, number>>({})
  const [insightText, setInsightText] = useState('')
  const [insightWhatWentWell, setInsightWhatWentWell] = useState('')
  const [insightPattern, setInsightPattern] = useState('')
  const [insightSuggestion, setInsightSuggestion] = useState('')
  const [isInsightLoading, setIsInsightLoading] = useState(true)
  const [fetchError, setFetchError] = useState(false)

  // Animated text display states
  const [displayPct, setDisplayPct] = useState(0)
  const [displayTaken, setDisplayTaken] = useState(0)
  const [displayMissed, setDisplayMissed] = useState(0)

  // Animation refs
  const ringAnim = useRef(new Animated.Value(0)).current
  const countTakenAnim = useRef(new Animated.Value(0)).current
  const countMissedAnim = useRef(new Animated.Value(0)).current
  const fadeAnim = useRef(new Animated.Value(0)).current
  const skeletonAnim = useRef(new Animated.Value(0.4)).current

  useFocusEffect(
    useCallback(() => {
      let isMounted = true

      async function loadStats() {
        setIsLoading(true)
        setFetchError(false)

        try {
          const now = new Date()
          const thirtyDaysAgo = new Date(now)
          thirtyDaysAgo.setDate(now.getDate() - 29)
          const endOfToday = new Date(now)
          endOfToday.setHours(23, 59, 59, 999)

          const { data, error } = await supabase
            .from('reminders')
            .select('*')
            .gte('scheduled_time', thirtyDaysAgo.toISOString())
            .lte('scheduled_time', endOfToday.toISOString())
            .order('scheduled_time', { ascending: true })

          if (error) throw error
          if (!isMounted) return

          const allData: Reminder[] = (data || []).filter((r: Reminder) => {
            const rTime = new Date(r.scheduled_time)
            return rTime <= now || r.is_completed
          })
          
          const total = allData.length
          const taken = allData.filter((r) => r.is_completed).length
          const missed = total - taken
          const pct = total > 0 ? Math.round((taken / total) * 100) : 0
          
          setTakenCount(taken)
          setMissedCount(missed)
          setAdherencePct(pct)

          // 5. Compute category stats
          const cats: Record<string, { taken: number; total: number; recent: boolean[] }> = {}
          allData.forEach((r) => {
            const rawName = r.category || 'Custom'
            const normalizedName = rawName.charAt(0).toUpperCase() + rawName.slice(1).toLowerCase()
            
            if (!cats[normalizedName]) {
              cats[normalizedName] = { taken: 0, total: 0, recent: [] }
            }
            cats[normalizedName].total += 1
            if (r.is_completed) cats[normalizedName].taken += 1
          })
          
          const catArray: CategoryStat[] = []
          for (const [name, stats] of Object.entries(cats)) {
            const meta = CATEGORY_META[name.toLowerCase()] || CATEGORY_META.custom
            const catReminders = allData.filter(r => {
              const rName = r.category || 'Custom'
              return rName.toLowerCase() === name.toLowerCase()
            }).reverse()
            const last5Raw = catReminders.slice(0, 5).map(r => r.is_completed ? 'done' as const : 'missed' as const).reverse()
            
            const last5: ('done' | 'missed' | 'empty')[] = [...last5Raw]
            while (last5.length < 5) {
              last5.unshift('empty')
            }

            catArray.push({
              name,
              emoji: meta.emoji,
              bgColor: meta.bgColor,
              accentColor: meta.accentColor,
              taken: stats.taken,
              total: stats.total,
              pct: Math.round((stats.taken / stats.total) * 100),
              last5
            })
          }
          catArray.sort((a, b) => b.total - a.total)
          setCategoryStats(catArray)

          // 6. Compute 30-day calendar
          const calendar: { date: Date; status: DayStatus }[] = []
          for (let i = 0; i < 30; i++) {
            const d = new Date(thirtyDaysAgo)
            d.setDate(thirtyDaysAgo.getDate() + i)
            d.setHours(0, 0, 0, 0)
            
            const tomorrow = new Date(d)
            tomorrow.setDate(tomorrow.getDate() + 1)
            
            const todayReset = new Date()
            todayReset.setHours(0, 0, 0, 0)

            if (d > todayReset) {
              calendar.push({ date: d, status: 'future' })
            } else {
              const dayReminders = allData.filter(r => {
                const rt = new Date(r.scheduled_time)
                return rt >= d && rt < tomorrow
              })
              
              if (dayReminders.length === 0) {
                calendar.push({ date: d, status: 'empty' })
              } else {
                const dTaken = dayReminders.filter(r => r.is_completed).length
                if (dTaken === dayReminders.length) {
                  calendar.push({ date: d, status: 'full' })
                } else if (dTaken === 0) {
                  calendar.push({ date: d, status: 'missed' })
                } else {
                  calendar.push({ date: d, status: 'partial' })
                }
              }
            }
          }
          setCalendarDays(calendar)

          // 7. Compute streak
          let currentStreak = 0
          let streakActive = true
          for (let i = calendar.length - 1; i >= 0; i--) {
            const status = calendar[i].status
            if (status === 'future') continue
            if (!streakActive) break
            
            if (status === 'full') {
              currentStreak++
            } else if (status === 'partial' || status === 'missed') {
              streakActive = false
            } else if (status === 'empty') {
              if (i > 0 && ['full', 'partial', 'missed'].includes(calendar[i-1].status)) {
                streakActive = false
              }
            }
          }
          setStreakCount(currentStreak)

          // 8. Compute 7-day trail
          const last7 = calendar.slice(-7)
          const daysOfWeek = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
          const trail = last7.map(d => {
            let trailStatus: 'done' | 'missed' | 'empty' = 'empty'
            if (d.status === 'full') trailStatus = 'done'
            else if (d.status === 'partial' || d.status === 'missed') trailStatus = 'missed'
            
            return {
              day: daysOfWeek[d.date.getDay()],
              status: trailStatus
            }
          })
          setTrailDays(trail)

          // 9. Compute heatmap
          const sevenDaysAgo = new Date(now)
          sevenDaysAgo.setDate(now.getDate() - 7)
          const recentData = allData.filter(r => new Date(r.scheduled_time) >= sevenDaysAgo)
          
          const heatMap: Record<string, number> = {}
          TIME_SLOTS.forEach(slot => {
            const slotReminders = recentData.filter(r => getTimeSlot(r.scheduled_time) === slot)
            if (slotReminders.length === 0) {
              heatMap[slot] = -1
            } else {
              const slotTaken = slotReminders.filter(r => r.is_completed).length
              heatMap[slot] = Math.round((slotTaken / slotReminders.length) * 100)
            }
          })
          setHeatmapData(heatMap)

          setReminders(allData)
          setIsLoading(false)

          // 11. Start animations
          Animated.parallel([
            Animated.timing(ringAnim, { toValue: pct, duration: 1200, useNativeDriver: false }),
            Animated.timing(countTakenAnim, { toValue: taken, duration: 1000, useNativeDriver: false }),
            Animated.timing(countMissedAnim, { toValue: missed, duration: 1000, useNativeDriver: false }),
            Animated.timing(fadeAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
          ]).start()

          // 12. Generate AI coaching insight
          setIsInsightLoading(true)
          Animated.loop(
            Animated.sequence([
              Animated.timing(skeletonAnim, { toValue: 1, duration: 700, useNativeDriver: true }),
              Animated.timing(skeletonAnim, { toValue: 0.4, duration: 700, useNativeDriver: true }),
            ])
          ).start()

          try {
            const categoryString = catArray.map(c => `${c.name}: ${c.pct}%`).join(', ') || 'None'
            
            let worstCategory = 'None'
            const validCats = catArray.filter(c => c.total >= 2)
            if (validCats.length > 0) {
              validCats.sort((a, b) => a.pct - b.pct)
              worstCategory = validCats[0].name
            }

            let bestSlot = 'None'
            let worstSlot = 'None'
            let highest = -1
            let lowest = 101
            for (const [slot, val] of Object.entries(heatMap)) {
              if (val !== -1) {
                if (val > highest) { highest = val; bestSlot = slot }
                if (val < lowest) { lowest = val; worstSlot = slot }
              }
            }

            const promptText = `Weekly medicine reminder stats:
Overall adherence: ${pct}%
Taken: ${taken}, Missed: ${missed}
Category breakdown: ${categoryString}
Worst performing category: ${worstCategory}
Best time of day: ${bestSlot}
Worst time of day: ${worstSlot}
Current streak: ${currentStreak} days

Return ONLY a JSON object, no markdown, no code fences:
{
  "whatWentWell": "one sentence about what the user did well this week",
  "pattern": "one specific pattern noticed, mention actual category or time if relevant",
  "suggestion": "one concrete actionable suggestion to improve, be specific not generic"
}
Keep each value under 20 words. Be warm, specific, and encouraging.
Do not use markdown or bullet points inside the strings.`

            const geminiResponse = await callGemini([
              { role: 'user', parts: [{ text: promptText }] }
            ])
            
            let jsonStr = geminiResponse
            jsonStr = jsonStr.replace(/```json/g, '').replace(/```/g, '').trim()
            
            const insightData = JSON.parse(jsonStr)
            
            if (isMounted) {
              setInsightWhatWentWell(insightData.whatWentWell || '')
              setInsightPattern(insightData.pattern || '')
              setInsightSuggestion(insightData.suggestion || '')
              setIsInsightLoading(false)
            }
          } catch (e) {
            console.error('Insight error', e)
            if (isMounted) setIsInsightLoading(false)
          }

        } catch (error) {
          console.error(error)
          if (isMounted) {
            setFetchError(true)
            setIsLoading(false)
          }
        }
      }

      loadStats()

      return () => {
        isMounted = false
      }
    }, [])
  )

  React.useEffect(() => {
    const rId = ringAnim.addListener(({ value }) => setDisplayPct(Math.round(value)))
    const tId = countTakenAnim.addListener(({ value }) => setDisplayTaken(Math.round(value)))
    const mId = countMissedAnim.addListener(({ value }) => setDisplayMissed(Math.round(value)))

    return () => {
      ringAnim.removeListener(rId)
      countTakenAnim.removeListener(tId)
      countMissedAnim.removeListener(mId)
    }
  }, [ringAnim, countTakenAnim, countMissedAnim])

  const handleShare = async () => {
    const message = `📊 My Auralert Weekly Report\n✅ Adherence: ${adherencePct}%\n💊 Taken: ${takenCount} reminders\n🔥 Streak: ${streakCount} days\nTracked with Auralert`
    await Share.share({ message })
  }

  if (isLoading) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>
          Loading your progress...
        </Text>
      </View>
    )
  }

  if (fetchError) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
        <Text style={[styles.errorText, { color: colors.mutedForeground }]}>
          Could not load data. Pull to refresh.
        </Text>
      </View>
    )
  }

  const strokeDashoffset = ringAnim.interpolate({
    inputRange: [0, 100],
    outputRange: [RING_CIRCUMFERENCE, 0],
  })

  const now = new Date()
  const lastWeek = new Date(now)
  lastWeek.setDate(now.getDate() - 6)
  const headerDateRange = `${lastWeek.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`

  const DOT_GAP = 5
  const DOT_SIZE = Math.floor((SCREEN_WIDTH - 40 - 32 - (DOT_GAP * 6)) / 7)
  
  const paddedCalendar: ({ date: Date; status: DayStatus } | null)[] = []
  if (calendarDays.length > 0) {
    const firstDay = calendarDays[0].date.getDay()
    for (let i = 0; i < firstDay; i++) {
      paddedCalendar.push(null)
    }
    paddedCalendar.push(...calendarDays)
  }

  const calendarRows: ({ date: Date; status: DayStatus } | null)[][] = []
  for (let i = 0; i < paddedCalendar.length; i += 7) {
    calendarRows.push(paddedCalendar.slice(i, i + 7))
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <Animated.View style={{ opacity: fadeAnim }}>
          
          <View style={styles.headerRow}>
            <View>
              <Text style={styles.headerTitle}>Your Progress</Text>
              <Text style={styles.headerDate}>{headerDateRange}</Text>
            </View>
            <TouchableOpacity onPress={handleShare} style={styles.shareButton}>
              <View style={styles.shareButtonInner}>
                <Text style={styles.shareIcon}>↑</Text>
              </View>
              <Text style={styles.shareText}>Share</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.heroContainer}>
            <View style={styles.svgWrapper}>
              <Svg width={140} height={140}>
                <Circle
                  cx={70} cy={70} r={RING_RADIUS}
                  stroke={colors.border} strokeWidth={RING_STROKE} fill="none"
                />
                <AnimatedCircle
                  cx={70} cy={70} r={RING_RADIUS}
                  stroke={getRingColor(adherencePct)}
                  strokeWidth={RING_STROKE}
                  fill="none"
                  strokeDasharray={`${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="round"
                  rotation="-90"
                  origin="70, 70"
                />
              </Svg>
              <View style={styles.heroRingInner}>
                <Text style={[styles.heroPct, { color: getRingColor(adherencePct) }]}>
                  {displayPct}%
                </Text>
                <Text style={styles.heroLabel}>{getRingLabel(adherencePct)}</Text>
              </View>
            </View>

            <View style={styles.heroStatsRow}>
              <View style={styles.heroStatBlock}>
                <Text style={[styles.heroStatValue, { color: colors.success }]}>
                  {displayTaken}
                </Text>
                <Text style={styles.heroStatLabel}>Taken</Text>
              </View>
              <View style={styles.heroStatDivider} />
              <View style={styles.heroStatBlock}>
                <Text style={[styles.heroStatValue, { color: colors.destructive }]}>
                  {displayMissed}
                </Text>
                <Text style={styles.heroStatLabel}>Missed</Text>
              </View>
            </View>
          </View>

          <View style={[styles.card, styles.streakCard]}>
            <View style={styles.streakHeader}>
              <Text style={styles.streakTitle}>
                🔥 {streakCount > 0 ? `${streakCount} day streak` : 'Start your streak today'}
              </Text>
              <Text style={styles.streakSubtitle}>Last 7 days</Text>
            </View>
            <View style={styles.trailRow}>
              {trailDays.map((item, idx) => (
                <View key={idx} style={styles.trailItem}>
                  <View style={[
                    styles.trailCircle,
                    item.status === 'done' && { backgroundColor: colors.primary },
                    item.status === 'missed' && { backgroundColor: colors.destructiveLight, borderWidth: 1.5, borderColor: colors.destructive },
                    item.status === 'empty' && { backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
                  ]}>
                    {item.status === 'done' && <Text style={styles.trailCheck}>✓</Text>}
                    {item.status === 'missed' && <Text style={styles.trailCross}>✕</Text>}
                  </View>
                  <Text style={[
                    styles.trailDayLabel,
                    item.status === 'done' && { color: colors.primary },
                    item.status === 'missed' && { color: colors.destructive },
                    item.status === 'empty' && { color: colors.faint },
                  ]}>
                    {item.day}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          <Text style={styles.sectionHeader}>By Category</Text>
          {categoryStats.length === 0 ? (
            <Text style={styles.emptyCategories}>No reminders recorded yet</Text>
          ) : (
            categoryStats.map((cat, idx) => (
              <View key={idx} style={[styles.card, styles.catCard]}>
                <View style={[styles.catEmojiCircle, { backgroundColor: cat.bgColor }]}>
                  <Text style={styles.catEmoji}>{cat.emoji}</Text>
                </View>
                
                <View style={styles.catMiddle}>
                  <Text style={styles.catName}>{cat.name}</Text>
                  <View style={styles.catBarRow}>
                    <View style={styles.catBarOuter}>
                      <View style={[styles.catBarInner, { backgroundColor: cat.accentColor, width: `${cat.pct}%` }]} />
                    </View>
                    <Text style={styles.catBarPct}>{cat.pct}%</Text>
                  </View>
                  <View style={styles.catDotsRow}>
                    {cat.last5.map((status, i) => (
                      <View key={i} style={[
                        styles.catDot,
                        status === 'done' && { backgroundColor: cat.accentColor },
                        status === 'missed' && { backgroundColor: colors.destructiveLight, borderWidth: 1, borderColor: colors.destructive },
                        status === 'empty' && { backgroundColor: colors.muted }
                      ]} />
                    ))}
                  </View>
                </View>

                <View style={styles.catRight}>
                  <Text style={[styles.catRightValue, { color: cat.accentColor }]}>
                    {cat.taken}/{cat.total}
                  </Text>
                  <Text style={styles.catRightLabel}>doses</Text>
                </View>
              </View>
            ))
          )}

          <Text style={[styles.sectionHeader, { marginTop: 20 }]}>30-Day Overview</Text>
          <View style={[styles.card, styles.calendarCard]}>
            <View style={styles.calDaysHeader}>
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d, i) => (
                <Text key={i} style={styles.calDayLabel}>{d}</Text>
              ))}
            </View>
            <View style={styles.calGrid}>
              {calendarRows.map((row, rIdx) => (
                <View key={rIdx} style={styles.calRow}>
                  {row.map((dayObj, dIdx) => {
                    if (!dayObj) {
                      return <View key={dIdx} style={{ width: DOT_SIZE, height: DOT_SIZE, marginHorizontal: DOT_GAP / 2, backgroundColor: 'transparent' }} />
                    }
                    const { status, date } = dayObj
                    const isFull = status === 'full'
                    const isPartial = status === 'partial'
                    const isMissed = status === 'missed'
                    const isEmpty = status === 'empty'
                    const isFuture = status === 'future'

                    return (
                      <View key={dIdx} style={[
                        styles.calCell,
                        { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2, marginHorizontal: DOT_GAP / 2 },
                        isFull && { backgroundColor: colors.primary },
                        isPartial && { backgroundColor: colors.warningLight, borderWidth: 1.5, borderColor: colors.warning },
                        isMissed && { backgroundColor: colors.destructiveLight, borderWidth: 1.5, borderColor: '#FCA5A5' },
                        isEmpty && { backgroundColor: colors.muted },
                        isFuture && { backgroundColor: 'transparent' },
                      ]}>
                        <Text style={[
                          styles.calCellText,
                          isFull && { color: colors.primaryForeground },
                          isPartial && { color: colors.warning },
                          isMissed && { color: colors.destructive },
                          isEmpty && { color: colors.faint },
                          isFuture && { color: 'transparent' },
                        ]}>
                          {date.getDate()}
                        </Text>
                      </View>
                    )
                  })}
                </View>
              ))}
            </View>

            <View style={styles.calLegendRow}>
              <View style={styles.calLegendItem}>
                <View style={[styles.calLegendDot, { backgroundColor: colors.primary }]} />
                <Text style={styles.calLegendText}>Full</Text>
              </View>
              <View style={styles.calLegendItem}>
                <View style={[styles.calLegendDot, { backgroundColor: colors.warningLight, borderWidth: 1, borderColor: colors.warning }]} />
                <Text style={styles.calLegendText}>Partial</Text>
              </View>
              <View style={styles.calLegendItem}>
                <View style={[styles.calLegendDot, { backgroundColor: colors.destructiveLight, borderWidth: 1, borderColor: '#FCA5A5' }]} />
                <Text style={styles.calLegendText}>Missed</Text>
              </View>
              <View style={styles.calLegendItem}>
                <View style={[styles.calLegendDot, { backgroundColor: colors.muted }]} />
                <Text style={styles.calLegendText}>No data</Text>
              </View>
            </View>
          </View>

          <Text style={[styles.sectionHeader, { marginTop: 20 }]}>Best Times</Text>
          <View style={[styles.card, styles.heatmapCard]}>
            <Text style={styles.heatmapSubtitle}>Your adherence by time of day (last 7 days)</Text>
            
            {TIME_SLOTS.map((slot, idx) => {
              const val = heatmapData[slot] ?? -1
              const noData = val === -1
              const icon = slot === 'Morning' ? '🌅' : slot === 'Afternoon' ? '☀️' : slot === 'Evening' ? '🌆' : '🌙'
              
              let fillCol = colors.destructive
              if (val >= 80) fillCol = colors.primary
              else if (val >= 50) fillCol = colors.warning

              return (
                <View key={idx} style={styles.heatmapRow}>
                  <View style={styles.heatmapLeft}>
                    <Text style={styles.heatmapIcon}>{icon}</Text>
                    <Text style={styles.heatmapLabel}>{slot}</Text>
                  </View>
                  <View style={styles.heatmapBarOuter}>
                    {noData ? (
                      <Text style={styles.heatmapNoData}>No data</Text>
                    ) : (
                      <View style={[styles.heatmapBarInner, { backgroundColor: fillCol, width: `${val}%` }]} />
                    )}
                  </View>
                  <Text style={[styles.heatmapPct, { color: noData ? 'transparent' : fillCol }]}>
                    {noData ? '' : `${val}%`}
                  </Text>
                </View>
              )
            })}
          </View>

          <View style={[styles.card, styles.aiCard]}>
            <View style={styles.aiHeaderRow}>
              <View style={styles.aiHeaderLeft}>
                <View style={styles.aiIconCircle}>
                  <Text style={styles.aiIcon}>✦</Text>
                </View>
                <Text style={styles.aiTitle}>Weekly Coach</Text>
              </View>
              <View style={styles.aiPill}>
                <Text style={styles.aiPillText}>Gemini</Text>
              </View>
            </View>

            {isInsightLoading ? (
              <View style={styles.aiSkeletonContainer}>
                <Animated.View style={[styles.aiSkeleton, { width: '100%', opacity: skeletonAnim }]} />
                <Animated.View style={[styles.aiSkeleton, { width: '80%', opacity: skeletonAnim }]} />
                <Animated.View style={[styles.aiSkeleton, { width: '60%', opacity: skeletonAnim }]} />
              </View>
            ) : (
              <View>
                {insightWhatWentWell ? (
                  <View style={styles.aiInsightRow}>
                    <View style={[styles.aiInsightDot, { backgroundColor: colors.primary, marginTop: 4 }]} />
                    <Text style={styles.aiInsightText}>{insightWhatWentWell}</Text>
                  </View>
                ) : null}
                
                {insightPattern ? (
                  <>
                    <View style={styles.aiDivider} />
                    <View style={styles.aiInsightRow}>
                      <View style={[styles.aiInsightDot, { backgroundColor: colors.warning, marginTop: 4 }]} />
                      <Text style={styles.aiInsightText}>{insightPattern}</Text>
                    </View>
                  </>
                ) : null}

                {insightSuggestion ? (
                  <>
                    <View style={styles.aiDivider} />
                    <View style={styles.aiInsightRow}>
                      <View style={[styles.aiInsightDot, { backgroundColor: colors.primary, marginTop: 4 }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.aiInsightText}>{insightSuggestion}</Text>
                        <TouchableOpacity onPress={() => router.push('/(tabs)/add')}>
                          <Text style={styles.aiActionText}>Tap to add as reminder →</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </>
                ) : null}
              </View>
            )}
          </View>

        </Animated.View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: 20,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    marginTop: 12,
  },
  errorText: {
    fontFamily: fonts.sans,
    fontSize: 14,
  },

  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: fonts.serif,
    fontSize: 26,
    color: colors.foreground,
  },
  headerDate: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.mutedForeground,
    marginTop: 4,
  },
  shareButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareButtonInner: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareIcon: {
    fontSize: 18,
    color: colors.primary,
    lineHeight: 20,
  },
  shareText: {
    fontFamily: fonts.sans,
    fontSize: 9,
    color: colors.mutedForeground,
    textAlign: 'center',
    marginTop: 2,
  },

  heroContainer: {
    alignItems: 'center',
    marginTop: 28,
  },
  svgWrapper: {
    width: 140,
    height: 140,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroRingInner: {
    position: 'absolute',
    width: 140,
    height: 140,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroPct: {
    fontFamily: fonts.serifBold,
    fontSize: 32,
  },
  heroLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.mutedForeground,
    marginTop: 2,
  },
  heroStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 20,
    gap: 32,
  },
  heroStatBlock: {
    alignItems: 'center',
  },
  heroStatValue: {
    fontFamily: fonts.serifBold,
    fontSize: 24,
  },
  heroStatLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.mutedForeground,
    marginTop: 4,
  },
  heroStatDivider: {
    width: 1,
    height: 32,
    backgroundColor: colors.border,
    marginHorizontal: 32,
  },

  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 0.5,
    borderColor: colors.border,
  },

  streakCard: {
    marginTop: 28,
  },
  streakHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  streakTitle: {
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    color: colors.foreground,
  },
  streakSubtitle: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.mutedForeground,
  },
  trailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  trailItem: {
    alignItems: 'center',
    gap: 6,
  },
  trailCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trailCheck: {
    fontFamily: fonts.sansBold,
    fontSize: 13,
    color: colors.primaryForeground,
  },
  trailCross: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.destructive,
  },
  trailDayLabel: {
    fontFamily: fonts.sans,
    fontSize: 10,
  },

  sectionHeader: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.mutedForeground,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginTop: 20,
    marginBottom: 12,
  },
  emptyCategories: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.faint,
    textAlign: 'center',
    marginTop: 12,
  },

  catCard: {
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  catEmojiCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catEmoji: {
    fontSize: 20,
  },
  catMiddle: {
    flex: 1,
    marginLeft: 12,
  },
  catName: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.foreground,
  },
  catBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
  },
  catBarOuter: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.muted,
    overflow: 'hidden',
  },
  catBarInner: {
    height: 6,
    borderRadius: 3,
  },
  catBarPct: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.mutedForeground,
    marginLeft: 8,
    width: 32,
    textAlign: 'right',
  },
  catDotsRow: {
    flexDirection: 'row',
    marginTop: 8,
    gap: 4,
  },
  catDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  catRight: {
    alignItems: 'center',
    marginLeft: 12,
  },
  catRightValue: {
    fontFamily: fonts.sansBold,
    fontSize: 15,
  },
  catRightLabel: {
    fontFamily: fonts.sans,
    fontSize: 10,
    color: colors.mutedForeground,
    textAlign: 'center',
  },

  calendarCard: {},
  calDaysHeader: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  calDayLabel: {
    flex: 1,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 10,
    color: colors.faint,
  },
  calGrid: {},
  calRow: {
    flexDirection: 'row',
    marginTop: 5,
  },
  calCell: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  calCellText: {
    fontFamily: fonts.sans,
    fontSize: 9,
  },
  calLegendRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    marginTop: 12,
    gap: 12,
  },
  calLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  calLegendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  calLegendText: {
    fontFamily: fonts.sans,
    fontSize: 10,
    color: colors.mutedForeground,
  },

  heatmapCard: {},
  heatmapSubtitle: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.mutedForeground,
    marginBottom: 14,
  },
  heatmapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  heatmapLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 110,
    gap: 4,
  },
  heatmapIcon: {
    fontSize: 16,
  },
  heatmapLabel: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.foreground,
  },
  heatmapBarOuter: {
    flex: 1,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.muted,
    overflow: 'hidden',
    marginHorizontal: 12,
    justifyContent: 'center',
  },
  heatmapBarInner: {
    height: 8,
    borderRadius: 4,
  },
  heatmapNoData: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.faint,
    marginLeft: 4,
  },
  heatmapPct: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    width: 36,
    textAlign: 'right',
  },

  aiCard: {
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#D1FAE5',
    marginTop: 20,
    marginBottom: 32,
  },
  aiHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  aiHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  aiIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiIcon: {
    fontSize: 12,
    color: colors.primary,
  },
  aiTitle: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.primary,
    marginLeft: 8,
  },
  aiPill: {
    backgroundColor: colors.secondary,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
  },
  aiPillText: {
    fontFamily: fonts.sansMedium,
    fontSize: 10,
    color: colors.secondaryForeground,
  },
  aiSkeletonContainer: {
    gap: 10,
  },
  aiSkeleton: {
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.muted,
  },
  aiInsightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  aiInsightDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  aiInsightText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.foreground,
    lineHeight: 20,
    flex: 1,
  },
  aiDivider: {
    height: 0.5,
    backgroundColor: colors.border,
    marginVertical: 10,
  },
  aiActionText: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.primary,
    marginTop: 8,
  },
})