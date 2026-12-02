// Feed consecutive buffers through the same converter as the microphone tap.
for channels: AVAudioChannelCount in [1, 2, 4, 16] {
  for interleaved in [false, true] {
    let layout = AVAudioChannelLayout(layoutTag: kAudioChannelLayoutTag_DiscreteInOrder | channels)!
    let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48_000, interleaved: interleaved, channelLayout: layout)
    let mono = AVAudioFormat(standardFormatWithSampleRate: format.sampleRate, channels: 1)
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1_024)!
    buffer.frameLength = buffer.frameCapacity
    let data = buffer.floatChannelData!
    for index in 0..<5 {
      let active = index == 0 ? 0 : Int(channels) - 1
      let level: Float = index == 0 ? 1 : 0.05
      for frame in 0..<Int(buffer.frameLength) {
        for channel in 0..<Int(channels) {
          data[channel][frame * buffer.stride] = channel == active ? (frame.isMultiple(of: 2) ? level : -level) : 0
        }
      }
      let result = recognitionInput(buffer, monoFormat: mono)
      if channels <= 2 {
        precondition(result === buffer)
      } else {
        precondition(result.format.channelCount == 1 && result.frameLength == buffer.frameLength)
        for frame in 0..<Int(buffer.frameLength) {
          precondition(result.floatChannelData![0][frame] == data[active][frame * buffer.stride])
        }
      }
    }
  }
}
