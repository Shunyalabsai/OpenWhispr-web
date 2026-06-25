import { useState, useRef, useCallback } from "react";

export function useBrowserAudioRecording() {
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);

  const startRecording = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : "audio/webm",
      });
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      return true;
    } catch (err) {
      console.error("Mic access denied:", err);
      return false;
    }
  }, []);

  const stopRecording = useCallback(async () => {
    return new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (!recorder || recorder.state === "inactive") {
        resolve({ success: false, error: "no active recording" });
        return;
      }
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        setIsRecording(false);
        setIsProcessing(true);
        resolve({ success: true, blob });
      };
      recorder.stop();
    });
  }, []);

  const cancelRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stream?.getTracks().forEach((t) => t.stop());
      recorder.stop();
    }
    setIsRecording(false);
    setIsProcessing(false);
  }, []);

  const cancelProcessing = useCallback(() => {
    setIsProcessing(false);
  }, []);

  const toggleListening = useCallback(async () => {
    if (!isRecording && !isProcessing) {
      await startRecording();
    } else if (isRecording) {
      const result = await stopRecording();
      if (result.success && result.blob) {
        try {
          const { transcribeLocal } = await import("../api/client.js");
          const res = await transcribeLocal(result.blob);
          setIsProcessing(false);
          return res;
        } catch (err) {
          setIsProcessing(false);
          return { success: false, error: err.message };
        }
      }
    }
  }, [isRecording, isProcessing, startRecording, stopRecording]);

  return {
    isRecording,
    isProcessing,
    startRecording,
    stopRecording,
    cancelRecording,
    cancelProcessing,
    toggleListening,
  };
}
