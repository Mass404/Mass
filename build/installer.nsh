; 编译时写死默认安装位置：这样在「浏览」里选文件夹后，NSIS 会自动在后面补上 \Mass
!macro customHeader
  InstallDir "$LOCALAPPDATA\Programs\Mass"
!macroend
