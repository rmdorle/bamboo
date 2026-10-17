import { useRef } from "react";
import { Animated, StyleSheet } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";

const LOGIN_BACKGROUND = require("../../assets/videos/login-background.mp4");

/**
 * Full-screen muted, looping background video.
 * Starts invisible and fades in once the first frame renders,
 * which prevents the black-frame flash while the native decoder initialises.
 */
export function BackgroundVideo() {
  const opacity = useRef(new Animated.Value(0)).current;
  const player = useVideoPlayer(LOGIN_BACKGROUND, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity }]} pointerEvents="none">
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        nativeControls={false}
        onFirstFrameRender={() => {
          Animated.timing(opacity, {
            toValue: 1,
            duration: 600,
            useNativeDriver: true,
          }).start();
        }}
      />
    </Animated.View>
  );
}
