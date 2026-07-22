import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  ActivityIndicator
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fonts } from '../constants/theme';
import { createReminderPipeline, PipelineReminderParams } from '../lib/createReminder';

type PlanReminder = {
  title: string;
  description: string;
  suggestedTime: string;
  repeatRule: string;
  suggestedLanguage: string;
  priority: string;
  recipient: string;
  deliveryModeSuggestion: string;
};

type Plan = {
  planTitle: string;
  shortDescription: string;
  reminders: PlanReminder[];
};

export default function PlanReviewScreen() {
  const router = useRouter();
  const { plan: planString } = useLocalSearchParams();

  const [plan, setPlan] = useState<Plan>(() => {
    try {
      return JSON.parse(planString as string) as Plan;
    } catch (e) {
      return { planTitle: 'Error', shortDescription: 'Could not load plan.', reminders: [] };
    }
  });

  const [isCreating, setIsCreating] = useState(false);
  const [progress, setProgress] = useState(0);

  const handleUpdateReminder = (index: number, key: keyof PlanReminder, value: string) => {
    setPlan((prev) => {
      const newReminders = [...prev.reminders];
      newReminders[index] = { ...newReminders[index], [key]: value };
      return { ...prev, reminders: newReminders };
    });
  };

  const handleDeleteReminder = (index: number) => {
    setPlan((prev) => {
      const newReminders = prev.reminders.filter((_, i) => i !== index);
      return { ...prev, reminders: newReminders };
    });
  };

  const handleConfirm = async () => {
    if (plan.reminders.length === 0) {
      Alert.alert("Empty Plan", "There are no reminders to create.");
      return;
    }

    setIsCreating(true);
    setProgress(0);
    let successCount = 0;

    try {
      for (let i = 0; i < plan.reminders.length; i++) {
        const r = plan.reminders[i];
        
        await createReminderPipeline({
          title: r.title,
          suggestedTime: r.suggestedTime,
          repeatRule: r.repeatRule,
          description: r.description,
          suggestedLanguage: r.suggestedLanguage,
          recipient: r.recipient,
          deliveryModeSuggestion: r.deliveryModeSuggestion
        });
        
        successCount++;
        setProgress(Math.round((successCount / plan.reminders.length) * 100));
      }

      Alert.alert(
        "Plan Created", 
        `Successfully created ${successCount} reminders!`,
        [{ text: "OK", onPress: () => router.back() }]
      );
    } catch (error: any) {
      Alert.alert("Error", `Failed during creation: ${error.message || 'Unknown error'}`);
      console.error(error);
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton} disabled={isCreating}>
            <Text style={styles.backButtonText}>✕ Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Review Plan</Text>
          <View style={{ width: 80 }} />
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          <View style={styles.planHeader}>
            <Text style={styles.planTitle}>{plan.planTitle}</Text>
            <Text style={styles.planDesc}>{plan.shortDescription}</Text>
          </View>

          {plan.reminders.map((r, idx) => (
            <View key={idx} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{r.title}</Text>
                  <Text style={styles.cardDesc}>{r.description}</Text>
                </View>
                <TouchableOpacity onPress={() => handleDeleteReminder(idx)} style={styles.deleteButton}>
                  <Text style={styles.deleteText}>Delete</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Time (HH:MM)</Text>
                <TextInput
                  style={styles.input}
                  value={r.suggestedTime}
                  onChangeText={(val) => handleUpdateReminder(idx, 'suggestedTime', val)}
                  placeholder="08:00"
                />
              </View>

              <View style={styles.row}>
                <View style={[styles.inputGroup, { flex: 1, marginRight: 8 }]}>
                  <Text style={styles.label}>Repeat Rule</Text>
                  <TextInput
                    style={styles.input}
                    value={r.repeatRule}
                    onChangeText={(val) => handleUpdateReminder(idx, 'repeatRule', val)}
                    placeholder="daily/weekly"
                  />
                </View>
                <View style={[styles.inputGroup, { flex: 1, marginLeft: 8 }]}>
                  <Text style={styles.label}>Recipient</Text>
                  <TextInput
                    style={styles.input}
                    value={r.recipient}
                    onChangeText={(val) => handleUpdateReminder(idx, 'recipient', val)}
                    placeholder="e.g. Me"
                  />
                </View>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Delivery Mode</Text>
                <TextInput
                  style={styles.input}
                  value={r.deliveryModeSuggestion}
                  onChangeText={(val) => handleUpdateReminder(idx, 'deliveryModeSuggestion', val)}
                  placeholder="e.g. Phone"
                />
              </View>
            </View>
          ))}
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity 
            style={[styles.confirmButton, isCreating && styles.confirmButtonDisabled]} 
            onPress={handleConfirm}
            disabled={isCreating}
          >
            {isCreating ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <ActivityIndicator size="small" color={colors.background} style={{ marginRight: 8 }} />
                <Text style={styles.confirmButtonText}>Creating... {progress}%</Text>
              </View>
            ) : (
              <Text style={styles.confirmButtonText}>Create All ({plan.reminders.length})</Text>
            )}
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
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.card,
  },
  backButton: {
    width: 80,
  },
  backButtonText: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.mutedForeground,
  },
  headerTitle: {
    fontFamily: fonts.sansBold,
    fontSize: 18,
    color: colors.foreground,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  planHeader: {
    marginBottom: 24,
  },
  planTitle: {
    fontFamily: fonts.sansBold,
    fontSize: 24,
    color: colors.primary,
    marginBottom: 8,
  },
  planDesc: {
    fontFamily: fonts.sans,
    fontSize: 15,
    color: colors.secondaryForeground,
    lineHeight: 22,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.muted,
  },
  cardTitle: {
    fontFamily: fonts.sansBold,
    fontSize: 16,
    color: colors.foreground,
    marginBottom: 4,
  },
  cardDesc: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.mutedForeground,
  },
  deleteButton: {
    backgroundColor: colors.destructiveLight,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    marginLeft: 12,
  },
  deleteText: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.destructive,
  },
  inputGroup: {
    marginBottom: 12,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  label: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.secondaryForeground,
    marginBottom: 6,
  },
  input: {
    backgroundColor: colors.input,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.foreground,
  },
  footer: {
    padding: 20,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  confirmButton: {
    backgroundColor: colors.primary,
    borderRadius: 99,
    paddingVertical: 16,
    alignItems: 'center',
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  confirmButtonDisabled: {
    opacity: 0.7,
  },
  confirmButtonText: {
    fontFamily: fonts.sansBold,
    fontSize: 16,
    color: colors.background,
  },
});
