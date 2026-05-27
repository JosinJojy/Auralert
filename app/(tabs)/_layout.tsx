import { colors, fonts } from "@/constants/theme";
import { Tabs } from "expo-router";
import { Platform, Text, View } from "react-native";
import { Ionicons } from '@expo/vector-icons';

import Animated, { useSharedValue, useAnimatedStyle, withSpring, withSequence, withTiming } from "react-native-reanimated";
import { useEffect } from "react";

type TabIconProps = {
  icon: string;
  label: string;
  focused: boolean;
};

function TabIcon({ icon, label, focused }: TabIconProps) {
  const scale = useSharedValue(1);

  useEffect(() => {
    if (focused) {
      scale.value = withSequence(
        withTiming(1.15, { duration: 100 }),
        withSpring(1)
      );
    } else {
      scale.value = 1;
    }
  }, [focused]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const getIconName = (name: string, isFocused: boolean): any => {
    switch (name) {
      case 'home': return isFocused ? 'home' : 'home-outline';
      case 'add': return 'add';
      case 'chat': return isFocused ? 'chatbubbles' : 'chatbubbles-outline';
      case 'stats': return isFocused ? 'stats-chart' : 'stats-chart-outline';
      default: return 'help';
    }
  };

  return (
    <View style={{ alignItems: "center", gap: 3, paddingTop: 6 }}>
      <Animated.View
        style={[{
          width: 38,
          height: 38,
          borderRadius: 19,
          backgroundColor: focused ? colors.primary : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }, animatedStyle]}
      >
        <Ionicons 
          name={getIconName(icon, focused)} 
          size={icon === "add" ? 24 : 20} 
          color={focused ? colors.background : colors.mutedForeground} 
        />
      </Animated.View>
      <Text
        style={{
          fontSize: 10,
          color: focused ? colors.primary : colors.mutedForeground,
          fontFamily: focused ? fonts.sansMedium : fonts.sans,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: colors.background,
          borderTopWidth: 0.5,
          borderTopColor: colors.border,
          height: Platform.OS === "ios" ? 84 : 68,
          paddingBottom: Platform.OS === "ios" ? 24 : 8,
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarShowLabel: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon icon="home" label="Home" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="add"
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon icon="add" label="Add" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon icon="chat" label="Chat" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="stats"
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon icon="stats" label="Stats" focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}