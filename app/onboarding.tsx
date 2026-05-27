import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Dimensions,
  Animated,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { colors, fonts } from '../constants/theme';

const { width, height } = Dimensions.get('window');

const LANGUAGES = [
  { id: 'en', name: 'English', flag: '🇬🇧' },
  { id: 'ml', name: 'Malayalam', flag: '🇮🇳' },
  { id: 'hi', name: 'Hindi', flag: '🇮🇳' },
  { id: 'ta', name: 'Tamil', flag: '🇮🇳' },
  { id: 'te', name: 'Telugu', flag: '🇮🇳' },
  { id: 'kn', name: 'Kannada', flag: '🇮🇳' },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const slideAnim = useRef(new Animated.Value(0)).current;

  const [language, setLanguage] = useState('en');
  const [name, setName] = useState('');

  const goToSlide = (index: number) => {
    Animated.timing(slideAnim, {
      toValue: -index * width,
      duration: 350,
      useNativeDriver: true,
    }).start();
  };

  const handleComplete = async () => {
    try {
      await AsyncStorage.setItem('auralert_onboarded', 'true');
      await AsyncStorage.setItem('auralert_language', language);
      if (name.trim()) {
        await AsyncStorage.setItem('auralert_name', name.trim());
      }
      router.replace('/(tabs)');
    } catch (e) {
      console.error('Failed to save onboarding data', e);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <Animated.View
        style={[
          styles.slider,
          { transform: [{ translateX: slideAnim }] },
        ]}
      >
        {/* Screen 1: Welcome */}
        <View style={styles.slide}>
          <View style={styles.content}>
            <View style={styles.circleContainer}>
              <View style={styles.circle} />
              <Text style={styles.emoji}>🔔</Text>
            </View>

            <View style={styles.textContainer}>
              <Text style={styles.title}>Never miss what matters.</Text>
              <Text style={styles.subtitle}>
                Auralert speaks your reminders aloud, in your language, at the right time.
              </Text>
            </View>
          </View>

          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.button}
              onPress={() => goToSlide(1)}
            >
              <Text style={styles.buttonText}>Get Started</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Screen 2: Language */}
        <View style={styles.slide}>
          <View style={styles.content}>
            <View style={styles.textContainer}>
              <Text style={styles.titleSmall}>Choose your language.</Text>
              <Text style={styles.subtitle}>
                Your reminders will be read aloud in this language.
              </Text>
            </View>

            <View style={styles.grid}>
              {LANGUAGES.map((lang) => {
                const isSelected = language === lang.id;
                return (
                  <TouchableOpacity
                    key={lang.id}
                    style={[
                      styles.card,
                      isSelected && styles.cardSelected,
                    ]}
                    onPress={() => setLanguage(lang.id)}
                  >
                    <Text style={styles.cardEmoji}>{lang.flag}</Text>
                    <Text
                      style={[
                        styles.cardText,
                        isSelected && styles.cardTextSelected,
                      ]}
                    >
                      {lang.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.button}
              onPress={() => goToSlide(2)}
            >
              <Text style={styles.buttonText}>Continue</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Screen 3: Name */}
        <View style={styles.slide}>
          <View style={styles.content}>
            <View style={styles.textContainer}>
              <Text style={styles.titleSmall}>What should we call you?</Text>
            </View>

            <TextInput
              style={styles.input}
              placeholder="Your name..."
              placeholderTextColor={colors.mutedForeground}
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
            />
          </View>

          <View style={styles.footer}>
            <TouchableOpacity
              style={[
                styles.button,
                !name.trim() && { opacity: 0.7 },
              ]}
              onPress={handleComplete}
              disabled={!name.trim()}
            >
              <Text style={styles.buttonText}>Start using Auralert</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  slider: {
    flex: 1,
    flexDirection: 'row',
    width: width * 3,
  },
  slide: {
    width,
    flex: 1,
  },
  content: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'android' ? 60 : 80,
  },
  footer: {
    paddingHorizontal: 24,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24,
  },
  circleContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 250,
    marginTop: 40,
  },
  circle: {
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: colors.primaryLight,
    opacity: 0.5,
    position: 'absolute',
  },
  emoji: {
    fontSize: 80,
  },
  textContainer: {
    marginTop: 40,
    marginBottom: 40,
  },
  title: {
    fontFamily: fonts.serif,
    fontSize: 36,
    color: colors.foreground,
    marginBottom: 16,
  },
  titleSmall: {
    fontFamily: fonts.serif,
    fontSize: 28,
    color: colors.foreground,
    marginBottom: 12,
  },
  subtitle: {
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 26,
    color: colors.mutedForeground,
  },
  button: {
    backgroundColor: colors.primary,
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontFamily: fonts.sansMedium,
    fontSize: 18,
    color: colors.background,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  card: {
    backgroundColor: colors.card,
    width: '48%',
    padding: 16,
    borderRadius: 16,
    marginBottom: 16,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  cardSelected: {
    backgroundColor: colors.primaryLight,
    borderColor: colors.primary,
  },
  cardEmoji: {
    fontSize: 24,
    marginBottom: 8,
  },
  cardText: {
    fontFamily: fonts.sansMedium,
    fontSize: 16,
    color: colors.foreground,
  },
  cardTextSelected: {
    fontFamily: fonts.sansMedium,
    color: colors.foreground,
  },
  input: {
    backgroundColor: colors.card,
    height: 56,
    borderRadius: 16,
    paddingHorizontal: 20,
    fontFamily: fonts.serif,
    fontSize: 22,
    color: colors.foreground,
  },
});
