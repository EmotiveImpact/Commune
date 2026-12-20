Pod::Spec.new do |s|
  s.name           = 'ReceiptText'
  s.version        = '1.0.0'
  s.summary        = 'Scans a receipt and reads its text on the phone, for Add a bill'
  s.description    = 'Wraps Apple\'s document scanner (VisionKit) and text reader (Vision) for Commune. Nothing leaves the phone.'
  s.author         = 'Commune'
  s.homepage       = 'https://ourcommune.io'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'Vision', 'VisionKit', 'ImageIO'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files   = '**/*.{h,m,mm,swift}'
end
