# Settings consumed by dmgbuild. Only the staged app is copied to the volume.
format = 'UDZO'
filesystem = 'HFS+'
compression_level = 9
files = [defines['app']]
symlinks = {'Applications': '/Applications'}
icon = defines['icon']
background = defines['background']
window_rect = ((160, 140), (660, 380))
icon_size = 108
text_size = 14
icon_locations = {'Facturamas.app': (158, 180), 'Applications': (502, 180)}
