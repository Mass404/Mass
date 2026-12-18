; 编译时写死默认安装位置：这样在「浏览」里选文件夹后，NSIS 会自动在后面补上 \Mass
!macro customHeader
  InstallDir "$LOCALAPPDATA\Programs\Mass"
!macroend

; 12-18 一个根目录：程序装在 <根>\app，数据 <根>\data、本机文件 <根>\local 在旁边（src/home.js 第一次启动时搬过去）。
; 更新时旧版本的卸载会删掉整个安装目录，所以程序必须单独在 \app 里，删的时候才碰不到 data 和 local。
; 以前装在 <根>（比如 D:\Mass）的：这次更新改装到 <根>\app；旧卸载删的是旧的 <根>，那时候里面只有旧程序（数据还在 D:\MassData、本机文件还在 %APPDATA%）。
!macro massAppDir
  StrCpy $R9 $INSTDIR 4 -4
  ${If} $R9 != "\app"
    StrCpy $INSTDIR "$INSTDIR\app"
  ${EndIf}
!macroend

!macro customInit
  !insertmacro massAppDir
!macroend

; 用户在「浏览」里换了位置：先补 \Mass（不然后面会补成 ...\app\Mass），再补 \app
!macro customPageAfterChangeDir
  Page custom massFixDir
  Function massFixDir
    ${StrContains} $R8 "${APP_FILENAME}" $INSTDIR
    ${If} $R8 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${EndIf}
    !insertmacro massAppDir
    Abort
  FunctionEnd
!macroend
