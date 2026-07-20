import { Feather } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Audio } from 'expo-av';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import React, { useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, Animated as RNAnimated, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fonts } from '../../constants/theme';
import { callGemini, callGeminiWithAudio, GeminiMessage } from '../../lib/gemini';
import { scheduleReminder } from '../../lib/notifications';
import { supabase } from '../../lib/supabase';
import { generateAndUploadTTS, generateUUID } from '../../lib/tts';

const CATEGORIES = [
  { id: 'medicine', label: 'Medicine', emoji: '💊' },
  { id: 'water', label: 'Water', emoji: '💧' },
  { id: 'exercise', label: 'Exercise', emoji: '🏃' },
  { id: 'doctor', label: 'Doctor', emoji: '🏥' },
  { id: 'custom', label: 'Custom', emoji: '✏️' },
];

const REPEAT_OPTIONS = ['Once', 'Daily', 'Weekly', 'Monthly'];

const LANGUAGES = [
  { id: 'en', label: 'English', flag: '🇬🇧' },
  { id: 'ml', label: 'Malayalam', flag: '🇮🇳' },
  { id: 'hi', label: 'Hindi', flag: '🇮🇳' },
  { id: 'ta', label: 'Tamil', flag: '🇮🇳' },
  { id: 'te', label: 'Telugu', flag: '🇮🇳' },
  { id: 'kn', label: 'Kannada', flag: '🇮🇳' },
];

export default function AddReminderScreen() {
  const [nlpText, setNlpText] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState(CATEGORIES[0].id);
  const [time, setTime] = useState(new Date());
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [repeat, setRepeat] = useState(REPEAT_OPTIONS[1]);
  const [language, setLanguage] = useState(LANGUAGES[0]);
  const [showLangModal, setShowLangModal] = useState(false);
  const [notes, setNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isParsingNLP, setIsParsingNLP] = useState(false);
  const [showBanner, setShowBanner] = useState(false);

  const [showRecipientModal, setShowRecipientModal] = useState(false);
  const [showCareForModal, setShowCareForModal] = useState(false);
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [recipient, setRecipient] = useState('Me');
  const [deliveryMode, setDeliveryMode] = useState<'PHONE' | 'HARDWARE' | 'BOTH'>('PHONE');
  const [customRecipient, setCustomRecipient] = useState('');
  const [selectedCareFor, setSelectedCareFor] = useState('Father');

  const [isRecording, setIsRecording] = useState(false);
  const [isProcessingAudio, setIsProcessingAudio] = useState(false);
  const recordingRef = useRef<Audio.Recording | null>(null);
  const waveAnim1 = useRef(new RNAnimated.Value(0.4)).current;
  const waveAnim2 = useRef(new RNAnimated.Value(0.7)).current;
  const waveAnim3 = useRef(new RNAnimated.Value(0.5)).current;
  const waveAnimRef = useRef<RNAnimated.CompositeAnimation | null>(null);

  const startWaveAnimation = () => {
    waveAnimRef.current = RNAnimated.loop(
      RNAnimated.parallel([
        RNAnimated.sequence([
          RNAnimated.timing(waveAnim1, { toValue: 1, duration: 400, useNativeDriver: true }),
          RNAnimated.timing(waveAnim1, { toValue: 0.3, duration: 400, useNativeDriver: true }),
        ]),
        RNAnimated.sequence([
          RNAnimated.timing(waveAnim2, { toValue: 0.3, duration: 300, useNativeDriver: true }),
          RNAnimated.timing(waveAnim2, { toValue: 1, duration: 300, useNativeDriver: true }),
        ]),
        RNAnimated.sequence([
          RNAnimated.timing(waveAnim3, { toValue: 1, duration: 500, useNativeDriver: true }),
          RNAnimated.timing(waveAnim3, { toValue: 0.3, duration: 500, useNativeDriver: true }),
        ]),
      ])
    );
    waveAnimRef.current.start();
  };

  const stopWaveAnimation = () => {
    if (waveAnimRef.current) {
      waveAnimRef.current.stop();
    }
    waveAnim1.setValue(0.4);
    waveAnim2.setValue(0.7);
    waveAnim3.setValue(0.5);
  };

  async function startRecording() {
    try {
      const permission = await Audio.requestPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Permission needed', 'Microphone access is required to record reminders.');
        return;
      }
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });
      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      recordingRef.current = recording;
      setIsRecording(true);
      startWaveAnimation();
    } catch (err) {
      Alert.alert('Error', 'Could not start recording.');
      console.error(err);
    }
  }

  async function stopRecordingAndProcess() {
    try {
      setIsRecording(false);
      stopWaveAnimation();
      setIsProcessingAudio(true);

      const recording = recordingRef.current;
      if (!recording) return;
      await recording.stopAndUnloadAsync();
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
      const uri = recording.getURI();
      recordingRef.current = null;
      if (!uri) throw new Error('No recording URI');

      const file = new File(uri);
      const base64 = await file.base64();

      const systemInstruction = `You are a reminder parser for a medicine reminder app. 
The user has spoken a description of their reminder. 
Extract reminder details and return ONLY a raw JSON object, no markdown, no code fences.
JSON format exactly:
{ "name": string, "category": string, "time": string, "repeat": string, "language": string, "notes": string }
Rules:
- category must be exactly one of: Medicine, Water, Exercise, Doctor, Custom
- time must be HH:MM in 24-hour format. If not mentioned use 08:00
- repeat must be exactly one of: once, daily, weekly, monthly. If not mentioned use daily
- language must be exactly one of: English, Malayalam, Hindi, Tamil, Telugu, Kannada. 
  Detect from the spoken language if possible, otherwise use English
- notes can be empty string`;

      const response = await callGeminiWithAudio(base64, 'audio/m4a', systemInstruction);
      
      const jsonString = response.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(jsonString);

      if (parsed.name) setName(parsed.name);
      if (parsed.category) {
        setCategory(parsed.category.toLowerCase());
      } else {
        setCategory('medicine');
      }
      if (parsed.time) {
        const [h, m] = parsed.time.split(':').map(Number);
        const d = new Date();
        d.setHours(h, m, 0, 0);
        setTime(d);
      }
      if (parsed.repeat) {
        const capitalizedRepeat = parsed.repeat.charAt(0).toUpperCase() + parsed.repeat.slice(1).toLowerCase();
        setRepeat(capitalizedRepeat);
      } else {
        setRepeat('Daily');
      }
      if (parsed.language) {
        const langObj = LANGUAGES.find(l => l.label.toLowerCase() === parsed.language.toLowerCase());
        if (langObj) setLanguage(langObj);
      }
      setNotes(parsed.notes ?? '');
      setShowBanner(true);
      setTimeout(() => setShowBanner(false), 3000);

    } catch (err) {
      Alert.alert('Could not process audio', 'Please try again or fill the fields manually.');
      console.error(err);
    } finally {
      setIsProcessingAudio(false);
    }
  }

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
  };

  const onTimeChange = (event: any, selectedDate?: Date) => {
    setShowTimePicker(false);
    if (selectedDate) {
      setTime(selectedDate);
    }
  };

  const handleNLPParse = async () => {
    if (!nlpText.trim()) {
      Alert.alert('Validation Error', 'Please type a reminder description first.');
      return;
    }

    setIsParsingNLP(true);

    try {
      const systemInstruction = `You are a reminder parser for a medicine reminder app. 
Extract reminder details from natural language input and return ONLY a raw JSON object. No markdown, no code fences, no explanation. 
JSON format exactly: 
{ "name": string, "category": string, "time": string, "repeat": string, "language": string, "notes": string }
Rules:
- category must be exactly one of: Medicine, Water, Exercise, Doctor, Custom
- time must be HH:MM in 24-hour format. If not mentioned, use 08:00
- repeat must be exactly one of: once, daily, weekly, monthly. If not mentioned, use daily
- language must be exactly one of: English, Malayalam, Hindi, Tamil, Telugu, Kannada. If not mentioned, use English
- notes can be empty string if nothing extra is mentioned`;

      const contents: GeminiMessage[] = [{ role: 'user', parts: [{ text: nlpText }] }];
      const result = await callGemini(contents, systemInstruction);

      const parsed = JSON.parse(result);

      if (parsed.name) setName(parsed.name);
      if (parsed.category) setCategory(parsed.category.toLowerCase());
      if (parsed.time) {
        const [hours, minutes] = parsed.time.split(':');
        const newDate = new Date();
        newDate.setHours(parseInt(hours, 10), parseInt(minutes, 10), 0, 0);
        setTime(newDate);
      }
      if (parsed.repeat) {
        const capitalizedRepeat = parsed.repeat.charAt(0).toUpperCase() + parsed.repeat.slice(1).toLowerCase();
        setRepeat(capitalizedRepeat);
      }
      if (parsed.language) {
        const langObj = LANGUAGES.find(l => l.label.toLowerCase() === parsed.language.toLowerCase());
        if (langObj) setLanguage(langObj);
      }
      if (parsed.notes !== undefined) setNotes(parsed.notes);

      setNlpText('');
      setShowBanner(true);
      setTimeout(() => setShowBanner(false), 3000);
    } catch (err) {
      console.error('NLP Parse Error:', err);
      Alert.alert('Error', 'Could not understand that. Please fill the fields manually.');
    } finally {
      setIsParsingNLP(false);
    }
  };

  const handleSave = () => {
    if (!name.trim()) {
      Alert.alert('Validation Error', 'Please enter a reminder name.');
      return;
    }
    setShowRecipientModal(true);
  };

  const executeSave = async () => {
    setIsSaving(true);
    
    try {
      const reminderId = generateUUID();
      const audioUrl = await generateAndUploadTTS(name, language.id, reminderId);
      
      if (!audioUrl) {
        Alert.alert("Warning", "Audio generation failed. The reminder will be saved but TTS might not work.");
      }

      const { data: newReminder, error } = await supabase
        .from('reminders')
        .insert({
          id: reminderId,
          name: name,
          category: category,
          scheduled_time: time.toISOString(),
          repeat_type: repeat.toLowerCase(),
          language: language.id,
          notes: notes,
          recipient: recipient,
          delivery_mode: deliveryMode,
          audio_url: audioUrl,
          hardware_status: 'pending',
        })
        .select()
        .single();
        
      if (error) {
        console.error("Error saving reminder:", error);
        Alert.alert("Error", "Could not save reminder. Make sure Supabase is configured.");
      } else if (newReminder) {
        const notificationId = await scheduleReminder(newReminder);
        
        await supabase
          .from("reminders")
          .update({ notification_id: notificationId })
          .eq("id", newReminder.id);

        router.replace('/(tabs)');
      }
    } catch (err) {
      console.error(err);
      Alert.alert("Error", "An unexpected error occurred.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
        <ScrollView 
          contentContainerStyle={styles.scrollContent} 
          showsVerticalScrollIndicator={false}
          automaticallyAdjustKeyboardInsets={true}
          keyboardShouldPersistTaps="handled"
        >
        
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>New Reminder</Text>
          <Text style={styles.subtitle}>Set it once, never forget.</Text>
        </View>

        {showBanner && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>✓ Reminder filled from your description — review and save</Text>
          </View>
        )}

        {/* Main Form Card */}
        <Animated.View style={styles.card} entering={SlideInDown.springify()}>
          
          {/* Field A: NLP Input */}
          <View style={styles.fieldContainer}>
            <Text style={styles.label}>OR TYPE NATURALLY</Text>
            <View style={styles.nlpInputContainer}>
              <TextInput
                style={styles.nlpInput}
                placeholder="Describe your reminder..."
                placeholderTextColor={colors.mutedForeground}
                value={nlpText}
                onChangeText={setNlpText}
                editable={!isRecording && !isProcessingAudio && !isParsingNLP}
              />

              {isRecording && (
                <View style={styles.waveContainer}>
                  <RNAnimated.View
                    style={[
                      styles.waveBar,
                      {
                        height: 16,
                        transform: [{ scaleY: waveAnim1 }],
                      },
                    ]}
                  />
                  <RNAnimated.View
                    style={[
                      styles.waveBar,
                      {
                        height: 22,
                        transform: [{ scaleY: waveAnim2 }],
                      },
                    ]}
                  />
                  <RNAnimated.View
                    style={[
                      styles.waveBar,
                      {
                        height: 16,
                        transform: [{ scaleY: waveAnim3 }],
                      },
                    ]}
                  />
                </View>
              )}

              {isProcessingAudio && (
                <ActivityIndicator
                  size="small"
                  color={colors.primary}
                  style={{ marginRight: 8 }}
                />
              )}

              <View style={styles.actionButtons}>
                <TouchableOpacity
                  style={[
                    styles.micButton,
                    isRecording ? styles.micButtonRecording : styles.micButtonIdle,
                  ]}
                  onPress={isRecording ? stopRecordingAndProcess : startRecording}
                  disabled={isProcessingAudio}
                >
                  {isRecording ? (
                    <Feather name="square" size={14} color="#FFFFFF" />
                  ) : (
                    <Feather name="mic" size={16} color={colors.foreground} />
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleNLPParse}
                  disabled={isRecording || isProcessingAudio || isParsingNLP}
                >
                  {isParsingNLP ? (
                    <ActivityIndicator color={colors.primary} style={{ marginLeft: 8 }} />
                  ) : (
                    <Text
                      style={[
                        styles.sparkleIcon,
                        (isRecording || isProcessingAudio) && { opacity: 0.5 },
                      ]}
                    >
                      ✦
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Field B: Name */}
          <View style={styles.fieldContainer}>
            <Text style={styles.label}>NAME</Text>
            <TextInput
              style={styles.textInput}
              value={name}
              onChangeText={setName}
            />
          </View>

          {/* Field C: Category */}
          <View style={styles.fieldContainer}>
            <Text style={styles.label}>CATEGORY</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillScroll}>
              {CATEGORIES.map(cat => {
                const isActive = category === cat.id;
                return (
                  <Pressable
                    key={cat.id}
                    style={[styles.pill, isActive && styles.pillActive]}
                    onPress={() => setCategory(cat.id)}
                  >
                    <Text style={[styles.pillText, isActive && styles.pillTextActive]}>
                      {cat.emoji} {cat.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {/* Field D: Time Picker */}
          <View style={styles.fieldContainer}>
            <Text style={styles.label}>TIME</Text>
            <Pressable style={styles.timeRow} onPress={() => setShowTimePicker(true)}>
              <Text style={styles.timeText}>{formatTime(time)}</Text>
              <Feather name="clock" size={24} color={colors.mutedForeground} />
            </Pressable>
            {showTimePicker && (
              <DateTimePicker
                value={time}
                mode="time"
                display="default"
                onChange={onTimeChange}
              />
            )}
          </View>

          {/* Field E: Repeat */}
          <View style={styles.fieldContainer}>
            <Text style={styles.label}>REPEAT</Text>
            <View style={styles.repeatContainer}>
              {REPEAT_OPTIONS.map(opt => {
                const isActive = repeat === opt;
                return (
                  <Pressable
                    key={opt}
                    style={[styles.pill, isActive && styles.pillActive, { marginBottom: 8 }]}
                    onPress={() => setRepeat(opt)}
                  >
                    <Text style={[styles.pillText, isActive && styles.pillTextActive]}>
                      {opt}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Field F: Language */}
          <View style={styles.fieldContainer}>
            <Text style={styles.label}>VOICE LANGUAGE</Text>
            <Pressable style={styles.langRow} onPress={() => setShowLangModal(true)}>
              <Text style={styles.langRowText}>{language.flag} {language.label}</Text>
              <Feather name="chevron-down" size={20} color={colors.mutedForeground} />
            </Pressable>
          </View>

          {/* Field G: Notes */}
          <View style={styles.fieldContainer}>
            <Text style={styles.label}>NOTES (OPTIONAL)</Text>
            <TextInput
              style={[styles.textInput, styles.notesInput]}
              multiline
              textAlignVertical="top"
              value={notes}
              onChangeText={setNotes}
            />
          </View>

        </Animated.View>

        {/* Save Button */}
        <TouchableOpacity 
          style={styles.saveButton} 
          onPress={handleSave}
          disabled={isSaving}
        >
          {isSaving ? (
            <ActivityIndicator color={colors.background} />
          ) : (
            <Text style={styles.saveButtonText}>Save Reminder</Text>
          )}
        </TouchableOpacity>

      </ScrollView>

      {/* Language Modal */}
      <Modal visible={showLangModal} animationType="slide" transparent={true}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Select Language</Text>
            <FlatList
              data={LANGUAGES}
              keyExtractor={item => item.id}
              renderItem={({ item }) => {
                const isSelected = language.id === item.id;
                return (
                  <Pressable 
                    style={styles.modalRow} 
                    onPress={() => {
                      setLanguage(item);
                      setShowLangModal(false);
                    }}
                  >
                    <Text style={styles.modalRowText}>{item.flag} {item.label}</Text>
                    <View style={[styles.radio, isSelected && styles.radioSelected]}>
                      {isSelected && <View style={styles.radioInner} />}
                    </View>
                  </Pressable>
                );
              }}
            />
            <TouchableOpacity style={styles.modalCloseButton} onPress={() => setShowLangModal(false)}>
              <Text style={styles.modalCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Recipient Modal */}
      <Modal visible={showRecipientModal} animationType="slide" transparent={true}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Who is this reminder for?</Text>
            {['Myself', 'Someone I Care For'].map(option => (
              <Pressable 
                key={option}
                style={styles.modalRow} 
                onPress={() => {
                  if (option === 'Myself') {
                    setRecipient('Me');
                    setShowRecipientModal(false);
                    setShowDeliveryModal(true);
                  } else {
                    setShowRecipientModal(false);
                    setShowCareForModal(true);
                  }
                }}
              >
                <Text style={styles.modalRowText}>{option}</Text>
                <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
              </Pressable>
            ))}
            <TouchableOpacity style={styles.modalCloseButton} onPress={() => setShowRecipientModal(false)}>
              <Text style={styles.modalCloseText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Care For Modal */}
      <Modal visible={showCareForModal} animationType="slide" transparent={true}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Select Recipient</Text>
            {['Father', 'Mother', 'Grandmother', 'Friend', 'Custom'].map(option => {
              const isSelected = selectedCareFor === option;
              return (
                <View key={option}>
                  <Pressable 
                    style={styles.modalRow} 
                    onPress={() => setSelectedCareFor(option)}
                  >
                    <Text style={styles.modalRowText}>{option}</Text>
                    <View style={[styles.radio, isSelected && styles.radioSelected]}>
                      {isSelected && <View style={styles.radioInner} />}
                    </View>
                  </Pressable>
                  {isSelected && option === 'Custom' && (
                    <TextInput
                      style={[styles.textInput, { marginBottom: 16 }]}
                      placeholder="Enter name"
                      value={customRecipient}
                      onChangeText={setCustomRecipient}
                      autoFocus
                    />
                  )}
                </View>
              );
            })}
            <TouchableOpacity 
              style={[styles.saveButton, { marginTop: 16 }]} 
              onPress={() => {
                setRecipient(selectedCareFor === 'Custom' ? (customRecipient || 'Custom') : selectedCareFor);
                setShowCareForModal(false);
                setShowDeliveryModal(true);
              }}
            >
              <Text style={styles.saveButtonText}>Next</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalCloseButton} onPress={() => setShowCareForModal(false)}>
              <Text style={styles.modalCloseText}>Back</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Delivery Modal */}
      <Modal visible={showDeliveryModal} animationType="slide" transparent={true}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Delivery Method</Text>
            {[
              { label: 'Phone', value: 'PHONE' },
              { label: 'Hardware', value: 'HARDWARE' },
              { label: 'Phone + Hardware', value: 'BOTH' }
            ].map(option => {
              const isSelected = deliveryMode === option.value;
              return (
                <Pressable 
                  key={option.value}
                  style={styles.modalRow} 
                  onPress={() => setDeliveryMode(option.value as 'PHONE'|'HARDWARE'|'BOTH')}
                >
                  <Text style={styles.modalRowText}>{option.label}</Text>
                  <View style={[styles.radio, isSelected && styles.radioSelected]}>
                    {isSelected && <View style={styles.radioInner} />}
                  </View>
                </Pressable>
              );
            })}
            <TouchableOpacity 
              style={[styles.saveButton, { marginTop: 16 }]} 
              onPress={() => {
                setShowDeliveryModal(false);
                executeSave();
              }}
            >
              <Text style={styles.saveButtonText}>Confirm & Save</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalCloseButton} onPress={() => setShowDeliveryModal(false)}>
              <Text style={styles.modalCloseText}>Back</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 40,
  },
  header: {
    marginBottom: 24,
  },
  title: {
    fontFamily: fonts.sansMedium,
    fontSize: 24,
    color: colors.foreground,
    marginBottom: 4,
  },
  subtitle: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.mutedForeground,
  },
  banner: {
    backgroundColor: '#6B8C6E',
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
  },
  bannerText: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.background,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: 20,
    padding: 20,
    marginBottom: 24,
  },
  fieldContainer: {
    marginBottom: 20,
  },
  label: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.mutedForeground,
    textTransform: 'uppercase',
    marginBottom: 8,
    letterSpacing: 0.5,
  },
  nlpInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF6F0', // cream100 background
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 4,
  },
  nlpInput: {
    flex: 1,
    padding: 10,
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.foreground,
  },
  waveContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 8,
  },
  waveBar: {
    width: 3,
    borderRadius: 2,
    backgroundColor: colors.destructive,
    marginHorizontal: 2,
  },
  actionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  micButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    marginRight: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  micButtonIdle: {
    backgroundColor: colors.primaryLight,
  },
  micButtonRecording: {
    backgroundColor: colors.destructive,
  },
  micButtonText: {
    fontSize: 16,
    textAlign: 'center',
  },
  micButtonTextRecording: {
    fontSize: 14,
    color: colors.primaryForeground,
  },
  sparkleIcon: {
    fontSize: 18,
    color: colors.primary,
    marginLeft: 8,
  },
  textInput: {
    backgroundColor: colors.border,
    borderRadius: 12,
    height: 48,
    paddingHorizontal: 14,
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    color: colors.foreground,
  },
  pillScroll: {
    gap: 8,
  },
  pill: {
    backgroundColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 99,
    marginRight: 8,
  },
  pillActive: {
    backgroundColor: colors.primary,
  },
  pillText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.mutedForeground,
  },
  pillTextActive: {
    fontFamily: fonts.sansMedium,
    color: colors.background,
  },
  timeRow: {
    backgroundColor: colors.border,
    borderRadius: 12,
    height: 56,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  timeText: {
    fontFamily: fonts.serif,
    fontSize: 28,
    color: colors.primary,
  },
  repeatContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  langRow: {
    backgroundColor: colors.border,
    borderRadius: 12,
    height: 48,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  langRowText: {
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    color: colors.foreground,
  },
  notesInput: {
    height: 80,
    paddingTop: 14,
  },
  saveButton: {
    backgroundColor: colors.primary,
    height: 56,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  saveButtonText: {
    fontFamily: fonts.sansBold,
    fontSize: 16,
    color: colors.background,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: 48,
  },
  modalTitle: {
    fontFamily: fonts.serif,
    fontSize: 20,
    color: colors.foreground,
    marginBottom: 20,
    textAlign: 'center',
  },
  modalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalRowText: {
    fontFamily: fonts.sansMedium,
    fontSize: 16,
    color: colors.foreground,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.mutedForeground,
    justifyContent: 'center',
    alignItems: 'center',
  },
  radioSelected: {
    borderColor: colors.primary,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.primary,
  },
  modalCloseButton: {
    marginTop: 24,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalCloseText: {
    fontFamily: fonts.sansMedium,
    fontSize: 16,
    color: colors.mutedForeground,
  },
});