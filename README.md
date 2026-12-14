# Laboratório Arcano

Suplemento de mesa para Foundry VTT 14.371 e dnd5e 6.1.2. A ficha do personagem tem um botão de frasco que abre o laboratório. O mestre também tem um painel no grupo de ferramentas de tokens.

## Instalação após a publicação

1. No Foundry, abra **Módulos → Instalar módulo**.
2. Cole o [endereço do manifest](https://github.com/Zarkila/laboratorio-arcano/releases/latest/download/module.json) e clique em **Instalar**.
3. No mundo dnd5e, ative **Laboratório Arcano** em **Gerenciar módulos**.

## Na mesa

- Cada projeto, encomenda e pendência mostra a fase em que está, o que acontece agora, o próximo passo e de quem é a vez: sua, do mestre ou do próximo descanso longo. As abas Pesquisa e Grimório abrem com o quadro **Neste descanso longo**, que lista o que ainda dá para fazer no descanso atual e o que só reabre no próximo. Toda ação que gasta ouro, espaço de magia, pergaminho ou o turno do descanso explica o que vai acontecer antes de você confirmar.
- Abra **Laboratório** para registrar o espaço, construir e instalar módulos. O dinheiro sai da ficha. Registre os descansos longos pela ficha normal.
- No painel do mestre, abra **Consultar → Laboratório**. **Desfazer upgrade** cancela uma obra ou reverte um upgrade concluído, devolve o ouro e restitui o componente quando o consumo foi registrado. **Excluir laboratório** apaga o registro e encerra os efeitos temporários de protótipos e infusões. O recipiente e as magias permanentes são preservados.
- Em **Pesquisa**, use **Criar proposta** ou copie uma magia existente. O mestre revisa no painel. Inicie e pague o projeto aprovado, registre os turnos opcionais e acompanhe o protótipo e as pendências.
- Conclua o projeto para encontrar o item nativo no **Grimório**. Use a ação de troca após o descanso quando a fórmula já puder ser aprendida. A magia que sai fica em **Magias substituídas**, no próprio Grimório, com a cópia salva e o botão **Desfazer troca**.
- Testes de pesquisa, complicações, protótipos e consultas abrem uma janela de rolagem para quem agiu. Antes de confirmar, marque vantagem ou desvantagem, some bônus ou ônus (como `1d4` ou `-2`), rerrole e escolha qual tentativa vale. Só o resultado confirmado entra no laboratório, e o histórico registra os ajustes. Fechar a janela depois de rolar confirma o resultado atual. Quem preferir rolagens automáticas desmarca **Janela de rolagem interativa** nas configurações do módulo.
- Quando um jogador faz algo que depende do mestre (proposta, ajuste final, encomenda, teste supervisionado, transcrição pronta ou complicação narrativa), o mestre recebe na hora um aviso fixo na tela, um som e uma mensagem sussurrada com o botão **Abrir no laboratório**. O painel do mestre lista essas pendências no topo de cada personagem.
- No **Criador**, use as abas de identidade, conjuração, atividades e prévia. Cada atividade abre o editor visual do próprio dnd5e, inclusive para parcelas, escalonamento, consumo, regiões e invocações. Para cobrar um item da ficha como componente, associe o consumo à Activity. Rascunhos ficam salvos por usuário e personagem. Busque e marque as listas de classe e subclasse em **Identidade**. Em **Conjuração e alvos**, escolha valores comuns ou use as opções de personalização para registrar detalhes e fórmulas.
- Para um efeito que o sistema não executa sozinho, registre a **resolução manual** na magia. Resolva pela descrição ou acione a atividade correspondente.

O mestre ativo processa as ações que alteram o estado do mundo. Os itens temporários de protótipo e de infusão usam as regras nativas de Activity, com um uso compartilhado e validade controlada pelo descanso do criador. Custos de transcrição usam a tabela de [inscrição de pergaminhos de 2024](https://www.dndbeyond.com/sources/dnd/br-2024/equipment#ScribingSpellScrolls).

Consulte o [checklist de regras e limitações](docs/checklist.md) para os detalhes de cada seção do suplemento.
