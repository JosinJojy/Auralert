import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fonts } from '../../constants/theme';
import { callGemini, GeminiMessage } from '../../lib/gemini';
import { scheduleReminder } from '../../lib/notifications';
import { supabase } from '../../lib/supabase';
import { generateAndUploadTTS, generateUUID } from '../../lib/tts';

type SuggestedReminder = {
  name: string;
  time: string;
  repeat: string;
};

function parseReminders(text: string): {
  cleanText: string;
  reminders: SuggestedReminder[];
} {
  const reminderSection = text.match(/REMINDERS:\n([\s\S]*?)$/);
  if (!reminderSection) return { cleanText: text.trim(), reminders: [] };

  const cleanText = text.replace(/REMINDERS:\n[\s\S]*$/, "").trim();
  const lines = reminderSection[1].trim().split("\n");

  const reminders: SuggestedReminder[] = lines
    .filter((line) => line.includes("|"))
    .map((line) => {
      const parts = line.replace(/^-\s*/, "").split("|").map((p) => p.trim());
      return {
        name:   parts[0] ?? "Reminder",
        time:   parts[1] ?? "08:00",
        repeat: parts[2] ?? "daily",
      };
    });

  return { cleanText, reminders };
}

// Message type definition
interface Message {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: Date;
  reminders?: SuggestedReminder[];
}

// Typing Indicator Component
const TypingIndicator = () => {
  const dot1 = useRef(new Animated.Value(1)).current;
  const dot2 = useRef(new Animated.Value(1)).current;
  const dot3 = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.loop(
      Animated.stagger(150, [
        Animated.sequence([
          Animated.timing(dot1, { toValue: 1.4, duration: 300, useNativeDriver: true }),
          Animated.timing(dot1, { toValue: 1.0, duration: 300, useNativeDriver: true })
        ]),
        Animated.sequence([
          Animated.timing(dot2, { toValue: 1.4, duration: 300, useNativeDriver: true }),
          Animated.timing(dot2, { toValue: 1.0, duration: 300, useNativeDriver: true })
        ]),
        Animated.sequence([
          Animated.timing(dot3, { toValue: 1.4, duration: 300, useNativeDriver: true }),
          Animated.timing(dot3, { toValue: 1.0, duration: 300, useNativeDriver: true })
        ])
      ])
    ).start();
  }, [dot1, dot2, dot3]);

  return (
    <View style={styles.aiMessageWrapper}>
      <View style={styles.avatarContainer}>
        <Text style={styles.avatarText}>A</Text>
      </View>
      <View style={styles.typingBubble}>
        <Animated.View style={[styles.dot, { transform: [{ scale: dot1 }] }]} />
        <Animated.View style={[styles.dot, { transform: [{ scale: dot2 }] }]} />
        <Animated.View style={[styles.dot, { transform: [{ scale: dot3 }] }]} />
      </View>
    </View>
  );
};

export default function ChatScreen() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [history, setHistory] = useState<GeminiMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [addingIds, setAddingIds] = useState<Set<string>>(new Set());
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const flatListRef = useRef<FlatList<Message>>(null);

  const suggestions = [
    '6 pack in 1 month 🏃',
    'Missed a dose? 💊',
    'Medicine with food? 🍽️',
    'Improve adherence 📈',
  ];

  const handleSend = async (textToSend: string) => {
    const trimmedText = textToSend.trim();
    if (!trimmedText || isLoading) return;

    const userMsg: Message = {
      id: Date.now().toString(),
      role: 'user',
      text: trimmedText,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText('');
    setIsLoading(true);

    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 100);

    try {
      const systemInstruction = `You are Auralert AI — an intelligent goal coach and health assistant built 
into a reminder app called Auralert. Your job is two things:
1. Give genuinely helpful, specific, actionable advice on ANY goal the user mentions.
2. Always end your response by suggesting a practical daily reminder plan 
   that Auralert can set for them to achieve that goal.

Rules for your responses:
- Give REAL, specific advice first. If someone asks how to get a 6-pack in 
  30 days, give them an actual workout and diet plan broken into steps. 
  If someone wants to read a 700-page book, calculate pages per day and 
  give a realistic reading schedule. Never be vague.
- Keep advice to 4-6 sentences max. Be direct, warm, and practical.
- After your advice, ALWAYS add a reminder suggestion block in this EXACT format 
  on a new line (this is mandatory, never skip it):

REMINDERS:
- [reminder name] | [time HH:MM 24hr] | [repeat: daily/weekly/once]
- [reminder name] | [time HH:MM 24hr] | [repeat: daily/weekly/once]

Example for 6-pack goal:
REMINDERS:
- Morning core workout | 06:30 | daily
- Evening cardio session | 18:00 | daily
- Drink 3L water | 08:00 | daily

Example for reading a book:
REMINDERS:
- Read 25 pages | 21:00 | daily
- Weekly reading check-in | 10:00 | weekly

- For medicine reminders, suggest taking times. For exercise, suggest workout times.
  For study goals, suggest study sessions. For water/sleep/diet, suggest those habits.
- The REMINDERS block must always use that exact format with pipe separators.
- Never tell users to just consult a doctor or trainer as your only response. 
  Always give real advice first, then add the professional disclaimer as one 
  short sentence at the end before the REMINDERS block.
- Do not use markdown, asterisks, or bullet symbols except in the REMINDERS block.
- Plain text for the advice section only. No bold, no headers.`;

      const nextHistory = [...history, { role: 'user' as const, parts: [{ text: trimmedText }] }];
      const recentHistory = nextHistory.slice(-10);

      const raw = await callGemini(recentHistory, systemInstruction);
      const { cleanText, reminders } = parseReminders(raw);

      const aiMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'model',
        text: cleanText,
        timestamp: new Date(),
        reminders: reminders.length > 0 ? reminders : undefined,
      };

      setMessages((prev) => [...prev, aiMsg]);
      setHistory([...recentHistory, { role: 'model', parts: [{ text: raw }] }]);
    } catch (error) {
      console.error('Chat error:', error);
      const errorMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'model',
        text: 'Sorry, I could not connect. Please check your internet and try again.',
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsLoading(false);
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }
  };

  const renderItem = ({ item }: { item: Message }) => {
    const isUser = item.role === 'user';
    const timeString = item.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    if (isUser) {
      return (
        <View style={styles.userMessageWrapper}>
          <View style={styles.userBubble}>
            <Text style={styles.userText}>{item.text}</Text>
          </View>
          <Text style={styles.timestampRight}>{timeString}</Text>
        </View>
      );
    }

    return (
      <View style={styles.aiMessageWrapper}>
        <View style={styles.avatarContainer}>
          <Text style={styles.avatarText}>A</Text>
        </View>
        <View style={styles.aiBubbleContainer}>
          <View style={styles.aiBubble}>
            <Text style={styles.aiText}>{item.text}</Text>
          </View>
          <Text style={styles.timestampLeft}>{timeString}</Text>

          {item.role === "model" && item.reminders && item.reminders.length > 0 && (
            <View
              style={{
                backgroundColor: colors.card,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.primaryLight,
                padding: 14,
                marginTop: 6,
                marginBottom: 12,
                alignSelf: "flex-start",
                width: "100%",
              }}
            >
              <Text
                style={{
                  fontFamily: fonts.sansMedium,
                  fontSize: 12,
                  color: colors.primary,
                  marginBottom: 10,
                }}
              >
                ✦ Suggested reminders for this goal
              </Text>

              {item.reminders.map((r, idx) => {
                const uniqueId = `${item.id}-${idx}`;
                const isAdding = addingIds.has(uniqueId);
                const isAdded = addedIds.has(uniqueId);

                return (
                  <View
                    key={idx}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingVertical: 6,
                      borderTopWidth: idx === 0 ? 0 : 0.5,
                      borderTopColor: colors.border,
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontFamily: fonts.sansMedium,
                          fontSize: 13,
                          color: colors.foreground,
                        }}
                      >
                        {r.name}
                      </Text>
                      <Text
                        style={{
                          fontFamily: fonts.sans,
                          fontSize: 11,
                          color: colors.mutedForeground,
                          marginTop: 1,
                        }}
                      >
                        {r.time} · {r.repeat}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => handleAddReminder(r, uniqueId)}
                      disabled={isAdding || isAdded}
                      style={{
                        backgroundColor: isAdded ? '#6B8C6E' : colors.primary,
                        borderRadius: 99,
                        paddingHorizontal: 12,
                        paddingVertical: 5,
                        marginLeft: 10,
                        minWidth: 64,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {isAdding ? (
                        <ActivityIndicator size="small" color={colors.background} />
                      ) : (
                        <Text
                          style={{
                            fontFamily: fonts.sansMedium,
                            fontSize: 11,
                            color: colors.background,
                          }}
                        >
                          {isAdded ? "Added ✓" : "+ Add"}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </View>
    );
  };

  const router = useRouter();

  async function handleAddReminder(r: SuggestedReminder, uniqueId: string) {
    if (addingIds.has(uniqueId) || addedIds.has(uniqueId)) return;
    
    setAddingIds((prev) => new Set(prev).add(uniqueId));

    try {
      const [hour, minute] = r.time.split(":").map(Number);
      const scheduledTime = new Date();
      scheduledTime.setHours(hour, minute, 0, 0);
      if (scheduledTime < new Date()) {
        scheduledTime.setDate(scheduledTime.getDate() + 1);
      }

      const reminderId = generateUUID();
      const audioUrl = await generateAndUploadTTS(r.name, "en", reminderId);
      if (!audioUrl) {
        Alert.alert("Warning", "Audio generation failed for this reminder.");
      }

      const { data, error } = await supabase
        .from("reminders")
        .insert({
          id: reminderId,
          name: r.name,
          category: "Custom",
          scheduled_time: scheduledTime.toISOString(),
          repeat_type: r.repeat.toLowerCase(),
          language: "en",
          notes: "Added from AI chat",
          recipient: 'Me',
          delivery_mode: 'PHONE',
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

      setAddedIds((prev) => new Set(prev).add(uniqueId));
    } catch (err) {
      Alert.alert("Error", "Could not add reminder. Please try again.");
      console.error(err);
    } finally {
      setAddingIds((prev) => {
        const next = new Set(prev);
        next.delete(uniqueId);
        return next;
      });
    }
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <KeyboardAvoidingView 
        style={{ flex: 1 }} 
        behavior="padding"
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.headerTitle}>Auralert AI</Text>
            <Text style={styles.headerSubtitle}>Your health assistant</Text>
          </View>
          <View style={styles.betaPill}>
            <Text style={styles.betaText}>Beta</Text>
          </View>
        </View>

        <FlatList
          ref={flatListRef}
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          style={styles.list}
          ListFooterComponent={isLoading ? <TypingIndicator /> : null}
          onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: false })}
          onLayout={() => flatListRef.current?.scrollToEnd({ animated: false })}
        />

        {messages.length === 0 && (
          <View style={styles.suggestionsContainer}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestionsScroll}>
              {suggestions.map((sug, idx) => (
                <TouchableOpacity key={idx} style={styles.chip} onPress={() => handleSend(sug)}>
                  <Text style={styles.chipText}>{sug}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        <View style={styles.inputBar}>
          <TextInput
            style={styles.textInput}
            value={inputText}
            onChangeText={setInputText}
            placeholder="Ask a health question..."
            placeholderTextColor={colors.mutedForeground}
            editable={!isLoading}
            onSubmitEditing={() => handleSend(inputText)}
            returnKeyType="send"
          />
          <TouchableOpacity
            style={[styles.sendButton, (!inputText.trim() || isLoading) && styles.sendButtonDisabled]}
            onPress={() => handleSend(inputText)}
            disabled={!inputText.trim() || isLoading}
          >
            <Text style={styles.sendIcon}>→</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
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
    padding: 20,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.border,
  },
  headerTitle: {
    fontFamily: fonts.sansMedium,
    fontSize: 24,
    color: colors.foreground,
  },
  headerSubtitle: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.mutedForeground,
    marginTop: 2,
  },
  betaPill: {
    backgroundColor: '#e0f2fe',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 99,
  },
  betaText: {
    color: colors.primary,
    fontFamily: fonts.sansMedium,
    fontSize: 10,
  },
  list: {
    flex: 1,
    paddingHorizontal: 16,
  },
  listContent: {
    paddingVertical: 16,
  },
  userMessageWrapper: {
    alignSelf: 'flex-end',
    marginBottom: 8,
    maxWidth: '75%',
  },
  userBubble: {
    backgroundColor: colors.primary,
    borderRadius: 18,
    borderBottomRightRadius: 4,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  userText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.background,
  },
  timestampRight: {
    fontFamily: fonts.sans,
    fontSize: 10,
    color: colors.faint,
    alignSelf: 'flex-end',
    marginTop: 4,
  },
  aiMessageWrapper: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    marginBottom: 8,
    maxWidth: '80%',
  },
  avatarContainer: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
    marginTop: 4,
  },
  avatarText: {
    color: colors.background,
    fontFamily: fonts.sansBold,
    fontSize: 12,
  },
  aiBubbleContainer: {
    flex: 1,
  },
  aiBubble: {
    backgroundColor: colors.card,
    borderRadius: 18,
    borderTopLeftRadius: 4,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  aiText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.foreground,
  },
  timestampLeft: {
    fontFamily: fonts.sans,
    fontSize: 10,
    color: colors.faint,
    alignSelf: 'flex-start',
    marginTop: 4,
  },
  suggestionsContainer: {
    paddingBottom: 16,
  },
  suggestionsScroll: {
    paddingHorizontal: 16,
  },
  chip: {
    backgroundColor: colors.border,
    borderRadius: 99,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginRight: 8,
  },
  chipText: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.foreground,
  },
  typingBubble: {
    backgroundColor: colors.card,
    borderRadius: 18,
    borderTopLeftRadius: 4,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.mutedForeground,
    marginHorizontal: 2,
  },
  inputBar: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderTopWidth: 0.5,
    borderTopColor: colors.border,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  textInput: {
    flex: 1,
    backgroundColor: colors.border,
    borderRadius: 16,
    height: 44,
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.foreground,
    paddingHorizontal: 14,
    marginRight: 8,
  },
  sendButton: {
    width: 44,
    height: 44,
    backgroundColor: colors.primary,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
  sendIcon: {
    fontFamily: fonts.sansBold,
    fontSize: 18,
    color: colors.background,
  },
});