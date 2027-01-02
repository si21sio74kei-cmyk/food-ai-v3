// ==================== 语音模块 ====================
// 从 app.js 拆分而出（适度模块化），依赖全局状态与工具函数（showToast 等）。
function setVoiceStageState(stateName) {
    const stage = document.getElementById('voice-stage');
    if (stage) stage.dataset.voiceState = stateName || 'idle';
}

function setRecordBtnLabel(text) {
    const label = document.getElementById('record-btn-label');
    if (label) label.textContent = text;
}

function setRecordBtnRecording(isRecording) {
    const btn = document.getElementById('record-btn');
    if (btn) btn.classList.toggle('is-recording', Boolean(isRecording));
}

function resetVoiceInteractionUI() {
    voiceRecognizedText = '';
    const initMsg = window.i18n ? window.i18n.t('voice.voice_input_placeholder') : '点击下方「按住说话」开始录音，识别结果会显示在这里';
    const display = document.getElementById('voice-input-display');
    if (display) {
        display.value = '';
        display.placeholder = initMsg;
    }
    document.getElementById('recording-progress').style.display = 'none';
    document.getElementById('record-btn').style.display = 'inline-flex';
    document.getElementById('record-btn').disabled = false;
    setRecordBtnLabel(window.i18n ? window.i18n.t('voice.record_button') : '按住说话');
    setRecordBtnRecording(false);
    setVoiceStageState('idle');
    document.getElementById('early-stop-btn').style.display = 'none';
    document.getElementById('early-stop-btn').disabled = false;  // 🔑 关键修复：恢复按钮可用状态
    document.getElementById('voice-confirm-buttons').style.display = 'none';
}

function stopRecordingIfActive() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
    }
    if (recordingTimer) {
        clearInterval(recordingTimer);
        recordingTimer = null;
    }
}

async function startVoiceRecording() {
    // 检查浏览器支持
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg = window.i18n ? window.i18n.t('common.mic_not_supported') : '❌ 您的浏览器不支持录音功能';
        showToast(msg);
        return;
    }

    try {
        // 请求麦克风权限
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                
        // 使用 MediaRecorder 录制 webm
        mediaRecorder = new MediaRecorder(stream);
        audioChunks = [];
                
        mediaRecorder.ondataavailable = (event) => {
            audioChunks.push(event.data);
        };
                
        mediaRecorder.onstop = async () => {
            // 停止所有音轨
            stream.getTracks().forEach(track => track.stop());
                    
            // 清除定时器
            if (recordingTimer) {
                clearInterval(recordingTimer);
                recordingTimer = null;
            }
                    
            // 隐藏进度条
            document.getElementById('recording-progress').style.display = 'none';
            document.getElementById('early-stop-btn').style.display = 'none';
                    
            // 如果用户提前停止且没有数据，提示重新录音
            if (audioChunks.length === 0) {
                const msg = window.i18n ? window.i18n.t('common.recording_stopped_early') : '⏹️ 已提前停止录音，请重新录音';
                document.getElementById('voice-input-display').value = msg;
                const reRecordText = window.i18n ? window.i18n.t('voice.re_record') : '重新录音';
                setRecordBtnLabel(reRecordText);
                setRecordBtnRecording(false);
                setVoiceStageState('error');
                return;
            }
                    
            // 创建 webm blob
            const webmBlob = new Blob(audioChunks, { type: 'audio/webm' });
                    
            //  显示"正在识别..."
            const recognizingText = window.i18n ? window.i18n.t('camera.recognizing') : '正在识别...';
            document.getElementById('voice-input-display').value = recognizingText;
            setVoiceStageState('busy');
                    
            // 将 webm 转换为 wav（使用 AudioContext）
            try {
                const arrayBuffer = await webmBlob.arrayBuffer();
                const audioContext = new (window.AudioContext || window.webkitAudioContext)();
                const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
                        
                // 转换为 wav 格式
                const wavBlob = audioBufferToWav(audioBuffer);
                        
                // 🌐 获取当前语言设置
                const currentLang = localStorage.getItem('fgai_language') || 'zh-CN';
                const asrLanguage = currentLang === 'en-US' ? 'en' : 'auto';
                
                // 调用后端 API 进行语音识别
                const formData = new FormData();
                formData.append('audio', wavBlob, 'recording.wav');
                formData.append('language', asrLanguage);  // 传递语言参数
                        
                const response = await fetch('/api/voice_recognize', {
                    method: 'POST',
                    body: formData
                });
                        
                const result = await response.json();
                        
                if (result.success) {
                    voiceRecognizedText = result.text;
                    // 🌐 使用国际化文本
                    const resultLabel = window.i18n ? window.i18n.t('voice.recognition_result') : '🎤 识别结果：';
                    const confirmHint = window.i18n ? window.i18n.t('voice.confirm_prompt') : '点击下方【确定】按钮使用 AI 解答';
                    document.getElementById('voice-input-display').value = `${resultLabel}\n${voiceRecognizedText}\n\n${confirmHint}`;
                    setVoiceStageState('result');
                    setRecordBtnRecording(false);
                            
                    // 隐藏录音按钮，显示确认按钮组
                    document.getElementById('record-btn').style.display = 'none';
                    document.getElementById('voice-confirm-buttons').style.display = 'flex';
                            
                    const successMsg = window.i18n ? window.i18n.t('voice.recognition_success') : '✅ 语音识别成功';
                    showToast(successMsg);
                } else {
                    // 🌐 使用国际化文本
                    const errorLabel = window.i18n ? window.i18n.t('voice.recognition_error') : '❌ 识别错误：';
                    document.getElementById('voice-input-display').value = `${errorLabel}${handleApiError(result.error)}`;
                    const failedMsg = window.i18n ? window.i18n.t('voice.recognition_failed') : '语音识别失败';
                    showToast(failedMsg);
                    const reRecordText = window.i18n ? window.i18n.t('voice.re_record') : '重新录音';
                    setRecordBtnLabel(reRecordText);
                    setRecordBtnRecording(false);
                    setVoiceStageState('error');
                }
            } catch (error) {
                console.error('音频转换或识别失败:', error);
                // 🌐 使用国际化文本
                const failLabel = window.i18n ? window.i18n.t('voice.recognition_error') : '❌ 识别失败：';
                document.getElementById('voice-input-display').value = `${failLabel}${error.message}`;
                const failedMsg = window.i18n ? window.i18n.t('voice.recognition_failed') : '语音识别失败';
                showToast(failedMsg);
                const reRecordText = window.i18n ? window.i18n.t('voice.re_record') : '重新录音';
                setRecordBtnLabel(reRecordText);
                setRecordBtnRecording(false);
                setVoiceStageState('error');
            }
        };
                
        //  关键修复：在开始新录音前，清理旧的计时器和状态
        if (recordingTimer) {
            clearInterval(recordingTimer);
            recordingTimer = null;
        }
        
        // 开始录音
        mediaRecorder.start();
        recordingStartTime = Date.now();
                
        // 更新 UI
        const recordingLabel = window.i18n ? window.i18n.t('common.recording_label_status') : '录音中...';
        setRecordBtnLabel(recordingLabel);
        setRecordBtnRecording(true);
        setVoiceStageState('recording');
        document.getElementById('record-btn').disabled = true;
        document.getElementById('early-stop-btn').style.display = 'inline-flex';
        document.getElementById('recording-progress').style.display = 'block';
        const recordingMsg = window.i18n ? window.i18n.t('common.recording_in_progress') : '🔴 正在录音，请说话...（最长 30 秒）\n\n说完可点击【✅ 确定】提前结束';
        document.getElementById('voice-input-display').value = recordingMsg;
        
        // 启动计时器更新进度条
        recordingTimer = setInterval(() => {
            const elapsed = Date.now() - recordingStartTime;
            const progress = Math.min(elapsed / MAX_RECORDING_DURATION, 1.0);
            const remaining = Math.ceil((MAX_RECORDING_DURATION - elapsed) / 1000);
                    
            document.getElementById('recording-progress-fill').style.transform = `scaleX(${progress})`;
            document.getElementById('recording-time').textContent = `${remaining}秒`;
                    
            // 达到最大时长自动停止
            if (elapsed >= MAX_RECORDING_DURATION) {
                mediaRecorder.stop();
            }
        }, 100);
                
    } catch (error) {
        console.error('麦克风访问失败:', error);
        document.getElementById('voice-input-display').value = `麦克风错误：${error.message}`;
        setVoiceStageState('error');
        setRecordBtnRecording(false);
        const msg = window.i18n ? window.i18n.t('common.mic_access_denied') : '无法访问麦克风，请检查权限设置';
        showToast(msg);
    }
}

// AudioBuffer 转 WAV 格式
function audioBufferToWav(buffer) {
    const numChannels = buffer.numberOfChannels;
    const sampleRate = buffer.sampleRate;
    const format = 1; // PCM
    const bitDepth = 16;
            
    let result;
    if (numChannels === 2) {
        result = interleave(buffer.getChannelData(0), buffer.getChannelData(1));
    } else {
        result = buffer.getChannelData(0);
    }
            
    const wavBuffer = encodeWAV(result, numChannels, sampleRate, bitDepth);
    return new Blob([wavBuffer], { type: 'audio/wav' });
}

function interleave(inputL, inputR) {
    const length = inputL.length + inputR.length;
    const result = new Float32Array(length);
    let index = 0;
    let inputIndex = 0;
            
    while (index < length) {
        result[index++] = inputL[inputIndex];
        result[index++] = inputR[inputIndex];
        inputIndex++;
    }
    return result;
}

function encodeWAV(samples, numChannels, sampleRate, bitDepth) {
    const byteRate = sampleRate * numChannels * (bitDepth / 8);
    const blockAlign = numChannels * (bitDepth / 8);
    const dataSize = samples.length * (bitDepth / 8);
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
            
    // RIFF chunk descriptor
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeString(view, 8, 'WAVE');
            
    // fmt sub-chunk
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitDepth, true);
            
    // data sub-chunk
    writeString(view, 36, 'data');
    view.setUint32(40, dataSize, true);
            
    // 写入音频数据
    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        offset += 2;
    }
            
    return buffer;
}

function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

function stopRecordingEarly() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        //  修复：使用国际化文本替代硬编码中文
        const stoppingText = window.i18n ? window.i18n.t('common.stopping') : '正在停止...';
        document.getElementById('early-stop-btn').textContent = stoppingText;
        document.getElementById('early-stop-btn').disabled = true;
        mediaRecorder.stop();
    }
}

function editVoiceText() {
    // 允许用户编辑识别的文字
    const textarea = document.getElementById('voice-input-display');
    textarea.focus();
    textarea.select();
    const msg = window.i18n ? window.i18n.t('common.text_modified') : '✏️ 您可以直接编辑文字';
    showToast(msg);
}

function cancelVoiceRecording() {
    // 取消并重置
    resetVoiceInteractionUI();
    document.getElementById('record-btn').style.display = 'inline-flex';
    setRecordBtnLabel(window.i18n ? window.i18n.t('voice.record_button') : '按住说话');
    const msg = window.i18n ? window.i18n.t('common.recording_cancelled') : '已取消录音';
    showToast(msg);
}

async function confirmAndAskAI() {
    if (!voiceRecognizedText) {
        const msg = window.i18n ? window.i18n.t('voice.re_record') : '❌ 请先录音';
        showToast(msg);
        return;
    }

    // 禁用确认按钮
    const buttons = document.querySelectorAll('#voice-confirm-buttons button');
    buttons.forEach(btn => btn.disabled = true);

    // 显示 AI 正在回复
    const displayEl = document.getElementById('voice-input-display');
    const thinkingMsg = window.i18n ? window.i18n.t('voice.ai_thinking') : '🤖 AI 正在思考...\n\n';
    const questionLabel = window.i18n ? window.i18n.t('voice.question_label') : '问题：';
    displayEl.value = thinkingMsg + questionLabel + voiceRecognizedText + '\n\n';

    try {
        const currentLanguage = window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';

        const response = await fetch('/api/chat_stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: voiceRecognizedText,
                language: currentLanguage
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        let fullContent = '';

        for await (const data of readSSEStream(response)) {
            if (data.error) {
                displayEl.value = '❌ ' + data.error;
                throw new Error(data.error);
            }
            if (data.done) {
                fullContent = data.full_content || data.content || fullContent;
                const answerTitle = window.i18n ? window.i18n.t('voice.answer_title') : '✅ AI 回答：';
                displayEl.value = answerTitle + '\n\n' + questionLabel + voiceRecognizedText + '\n\n' + fullContent;
                const msg = window.i18n ? window.i18n.t('common.operation_success') : '✅ AI 已回答';
                showToast(msg);
            } else if (data.content) {
                fullContent += data.content;
                const answeringTitle = window.i18n ? window.i18n.t('voice.answering_title') : '🤖 AI 回答中...';
                displayEl.value = answeringTitle + '\n\n' + questionLabel + voiceRecognizedText + '\n\n' + fullContent;
                // 滚动到最新内容
                displayEl.scrollTop = displayEl.scrollHeight;
            }
        }
    } catch (error) {
        const isZh = window.i18n ? window.i18n.getCurrentLanguage() === 'zh-CN' : true;
        displayEl.value = (isZh ? '❌ 网络错误：' : '❌ Network error: ') + error.message;
        const msg = window.i18n ? window.i18n.t('common.network_error_retry') : '❌ Network error';
        showToast(msg);
    } finally {
        buttons.forEach(btn => btn.disabled = false);

        document.getElementById('voice-confirm-buttons').style.display = 'none';
        document.getElementById('record-btn').style.display = 'inline-flex';
        setRecordBtnLabel(window.i18n ? window.i18n.t('voice.record_button') : '按住说话');
        setRecordBtnRecording(false);
        document.getElementById('record-btn').disabled = false;
        if (!displayEl.value.trim()) setVoiceStageState('idle');

        voiceRecognizedText = '';
    }
}
